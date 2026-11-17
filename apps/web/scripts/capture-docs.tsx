import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { renderToStaticMarkup } from "react-dom/server";

import { Flags } from "../src/features/docs/flags";
import type { PackageEditions } from "../src/features/docs/versions";
import { editionLink } from "../src/features/docs/versions";

const groups = ["input", "output", "selection", "registry", "other"] as const;
const semver = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

function includes(file: string): string {
	return readFileSync(file, "utf8").replace(/<include>(.*?)<\/include>/g, (_, name: string) =>
		includes(resolve(dirname(file), name)),
	);
}

function manifestVersion(webRoot: string, pkg: string) {
	const manifest =
		pkg === "web"
			? join(webRoot, "package.json")
			: resolve(webRoot, "../../packages", pkg, "package.json");
	const { version } = JSON.parse(readFileSync(manifest, "utf8"));
	if (typeof version !== "string" || !semver.test(version))
		throw new Error("Manifest must have an exact semver");
	return version;
}

function prepareCapture(webRoot: string, pkg: string) {
	if (!/^[a-z][a-z0-9-]*$/.test(pkg)) throw new Error("Expected a package directory name");
	const catalogFile = join(webRoot, "content/package-editions.json");
	const catalog: PackageEditions = JSON.parse(readFileSync(catalogFile, "utf8"));
	const config = catalog[pkg];
	if (!config?.editions.next) throw new Error(`No configured ${pkg}/next edition`);
	const next = config.editions.next;
	const version = manifestVersion(webRoot, pkg);
	const source = join(webRoot, "content/docs", pkg, "next");
	const target = join(webRoot, "content/docs", pkg, version);
	if (existsSync(target) || config.editions[version])
		throw new Error(`Refusing to overwrite ${pkg}/${version}`);
	const links = { ...next.links, [pkg]: version };
	for (const [other, exact] of Object.entries(links)) {
		if (other !== pkg && (!semver.test(exact) || !catalog[other]?.editions[exact]))
			throw new Error(`Pin ${other} to a released edition before capture`);
	}
	return { catalogFile, catalog, config, source, target, links, version };
}

export function captureDocs(webRoot: string, pkg: string) {
	const { catalogFile, catalog, config, source, target, links, version } = prepareCapture(
		webRoot,
		pkg,
	);
	const files = readdirSync(source, { recursive: true, encoding: "utf8" }).flatMap((relative) => {
		const file = join(source, relative);
		if (statSync(file).isDirectory() || relative === "snapshot.json") return [];
		if (!/\.mdx?$/.test(relative)) return { relative, data: readFileSync(file) };
		let text = includes(file).replace(
			/<Flags\s+group=["']([^"']+)["']\s*\/>/g,
			(_, name: string) => {
				const group = groups.find((value) => value === name);
				if (!group) throw new Error(`Unknown Flags group: ${name}`);
				return renderToStaticMarkup(<Flags group={group} />).replaceAll(
					"class=",
					"className=",
				);
			},
		);
		if (/<Flags\b|<include\b/.test(text)) throw new Error(`Unfrozen live content: ${relative}`);
		text = text.replace(/\/docs(?:\/[\w./-]*)?(?:#[\w-]*)?/g, (href) => {
			const canonical = editionLink(href, `/docs/${pkg}/next`, catalog);
			return canonical.replace(
				/^(\/docs\/([^/]+))\/next(?=[/#]|$)/,
				(_, base: string, owner: string) => {
					const exact = links[owner];
					if (!exact || !semver.test(exact))
						throw new Error(`Missing exact link target for ${owner}`);
					return `${base}/${exact}`;
				},
			);
		});
		return { relative, data: Buffer.from(text) };
	});
	const metadata = JSON.parse(readFileSync(join(source, "meta.json"), "utf8"));
	const snapshot: Record<string, string> = {};
	for (const { relative, data } of files) {
		const file = join(target, relative);
		mkdirSync(dirname(file), { recursive: true });
		const materialized =
			relative === "meta.json"
				? Buffer.from(JSON.stringify({ ...metadata, title: version, root: "version" }))
				: data;
		writeFileSync(file, materialized);
		snapshot[relative.replaceAll("\\", "/")] = digest(materialized);
	}
	writeFileSync(join(target, "snapshot.json"), JSON.stringify(snapshot, null, "\t") + "\n");
	config.editions[version] = { links };
	config.default = version;
	writeFileSync(catalogFile, JSON.stringify(catalog, null, "\t") + "\n");
	return version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const pkg = process.argv[2];
	if (!pkg) throw new Error("Usage: tsx scripts/capture-docs.tsx <package>");
	console.log(
		`Captured ${pkg}@${captureDocs(resolve(dirname(fileURLToPath(import.meta.url)), ".."), pkg)}; next remains editable`,
	);
}
