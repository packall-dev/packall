import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { renderToStaticMarkup } from "react-dom/server";

import { Flags } from "../src/features/docs/flags";
import { defaultEdition, SEMVER_RE, versionAnchor } from "../src/features/docs/versions";

const groups = ["input", "output", "selection", "registry", "other"] as const;

function includes(file: string): string {
	return readFileSync(file, "utf8").replace(/<include>(.*?)<\/include>/g, (_, name: string) =>
		includes(resolve(dirname(file), name.trim())),
	);
}

function freezeHtmlForMdx(markup: string): string {
	const parts = markup.split(/(<[^>]+>)/g);
	let result = "";
	for (const part of parts) {
		if (!part) continue;
		if (part.startsWith("<") && part.endsWith(">")) {
			result += part.startsWith("</") ? part : part.replace(/\bclass=/g, "className=");
			continue;
		}
		result += part.replaceAll("{", "&#123;").replaceAll("}", "&#125;");
	}
	return result;
}

function rewriteVersionLinks(
	text: string,
	pkg: string,
	version: string,
	released: Readonly<Record<string, string>>,
): string {
	const rewriteTarget = (href: string): string => {
		const match = /^\/docs\/([^/?#]+)\/version\/next([/?#].*)?$/.exec(href);
		if (!match) return href;
		const owner = match[1];
		if (!owner) return href;
		const suffix = match[2] ?? "";
		if (owner === pkg) return `/docs/${pkg}/version/${version}${suffix}`;
		const exact = Object.hasOwn(released, owner) ? released[owner] : undefined;
		if (!exact) {
			throw new Error(`Missing released edition for ${owner} referenced from ${pkg}`);
		}
		return `/docs/${owner}/version/${exact}${suffix}`;
	};

	const tokenPattern =
		/(```[\s\S]*?```|`[^`\n]+`)|(\]\(\s*)([^)\s]+)|(\bhref\s*=\s*)(["'])([^"']+)\5/g;
	return text.replace(
		tokenPattern,
		(
			full,
			code: string | undefined,
			mdPrefix: string | undefined,
			mdHref: string | undefined,
			jsxPrefix: string | undefined,
			quote: string | undefined,
			jsxHref: string | undefined,
		) => {
			if (code !== undefined) return code;
			if (mdPrefix !== undefined && mdHref !== undefined) {
				return `${mdPrefix}${rewriteTarget(mdHref)}`;
			}
			if (jsxPrefix !== undefined && quote !== undefined && jsxHref !== undefined) {
				return `${jsxPrefix}${quote}${rewriteTarget(jsxHref)}${quote}`;
			}
			return full;
		},
	);
}

function manifestVersion(webRoot: string, pkg: string): string {
	const manifest =
		pkg === "web"
			? join(webRoot, "package.json")
			: resolve(webRoot, "../../packages", pkg, "package.json");
	const { version } = JSON.parse(readFileSync(manifest, "utf8"));
	if (typeof version !== "string" || !SEMVER_RE.test(version)) {
		throw new Error("Manifest must have an exact semver");
	}
	return version;
}

function releasedDefaultsFromDisk(webRoot: string): Record<string, string> {
	const docsRoot = join(webRoot, "content/docs");
	const defaults: Record<string, string> = {};
	for (const entry of readdirSync(docsRoot, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const metaPath = join(docsRoot, entry.name, "meta.json");
		if (!existsSync(metaPath)) continue;
		const meta = JSON.parse(readFileSync(metaPath, "utf8"));
		if (meta.root !== "package") continue;
		const versionDir = join(docsRoot, entry.name, "version");
		if (!existsSync(versionDir)) continue;
		const versions = readdirSync(versionDir, { withFileTypes: true })
			.filter((dir) => dir.isDirectory() && SEMVER_RE.test(dir.name))
			.map((dir) => dir.name);
		const picked = defaultEdition(versions);
		if (picked) defaults[entry.name] = picked;
	}
	return defaults;
}

function prepareCapture(webRoot: string, pkg: string) {
	if (!/^[a-z][a-z0-9-]*$/.test(pkg)) throw new Error("Expected a package directory name");
	const source = join(webRoot, "content/docs", pkg, "version/next");
	if (!existsSync(join(source, "meta.json"))) {
		throw new Error(`Missing ${pkg}/version/next directory`);
	}
	const version = manifestVersion(webRoot, pkg);
	const target = join(webRoot, "content/docs", pkg, "version", version);
	if (existsSync(target)) {
		throw new Error(`Refusing to overwrite ${pkg}/version/${version}`);
	}
	const released = releasedDefaultsFromDisk(webRoot);
	return { source, target, version, released };
}

export function captureDocs(webRoot: string, pkg: string): string {
	const { source, target, version, released } = prepareCapture(webRoot, pkg);
	const files = readdirSync(source, { recursive: true, encoding: "utf8" }).flatMap((relative) => {
		const normalized = relative.replaceAll("\\", "/");
		const file = join(source, relative);
		if (statSync(file).isDirectory() || normalized === "meta.json") return [];
		if (!/\.mdx?$/.test(normalized)) return { relative: normalized, data: readFileSync(file) };
		let text = includes(file).replace(
			/<Flags\s+group=["']([^"']+)["']\s*\/>/g,
			(_, name: string) => {
				const group = groups.find((value) => value === name);
				if (!group) throw new Error(`Unknown Flags group: ${name}`);
				return freezeHtmlForMdx(renderToStaticMarkup(<Flags group={group} />));
			},
		);
		if (/<Flags\b|<include\b/.test(text)) {
			throw new Error(`Unfrozen live content: ${normalized}`);
		}
		text = rewriteVersionLinks(text, pkg, version, released);
		return { relative: normalized, data: Buffer.from(text) };
	});

	const metadata = JSON.parse(readFileSync(join(source, "meta.json"), "utf8"));
	const pages = Array.isArray(metadata.pages)
		? metadata.pages.map((entry: unknown) =>
				entry === `[Changelog](/docs/${pkg}/changelog)`
					? `[Changelog](/docs/${pkg}/changelog#${versionAnchor(version)})`
					: entry,
			)
		: undefined;
	const frozenMeta = {
		...metadata,
		title: version,
		root: "version",
		...(pages ? { pages } : {}),
	};

	mkdirSync(target, { recursive: true });
	writeFileSync(join(target, "meta.json"), JSON.stringify(frozenMeta) + "\n");
	for (const { relative, data } of files) {
		const file = join(target, relative);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, data);
	}
	return version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const pkg = process.argv[2];
	if (!pkg) throw new Error("Usage: tsx scripts/capture-docs.tsx <package>");
	console.log(
		`Captured ${pkg}@${captureDocs(resolve(dirname(fileURLToPath(import.meta.url)), ".."), pkg)}; next remains editable`,
	);
}
