import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

import { staticClient } from "fumadocs-core/search/client/orama-static";

import {
	SEMVER_RE,
	defaultEdition,
	docsScope,
	legacyDocsPaths,
	resolveLegacyOrPackagePath,
	versionAnchor,
} from "../src/features/docs/versions.ts";

const docs = new URL("../content/docs/", import.meta.url);
const output = new URL("../.output/public/", import.meta.url);

assert(
	!readdirSync(docs, { withFileTypes: true }).some(
		(entry) => entry.isDirectory() && (entry.name === "main" || /^\d/.test(entry.name)),
	),
	"Global or main documentation edition",
);

const packageDirs = readdirSync(docs, { withFileTypes: true })
	.filter((entry) => {
		if (!entry.isDirectory()) return false;
		const meta = new URL(`${entry.name}/meta.json`, docs);
		return existsSync(meta) && JSON.parse(readFileSync(meta, "utf8")).root === "package";
	})
	.map((entry) => entry.name);

assert(packageDirs.length > 0, "Expected at least one package docs root");
const packageSlugs = new Set(packageDirs);

const packages = {};
for (const pkg of packageDirs) {
	assert(
		existsSync(new URL(`${pkg}/changelog.mdx`, docs)),
		`Missing shared package changelog: ${pkg}/changelog.mdx`,
	);
	assert(
		!existsSync(new URL(`${pkg}/index.mdx`, docs)),
		`Unexpected obsolete package index stub: ${pkg}/index.mdx`,
	);

	const versionDir = new URL(`${pkg}/version/`, docs);
	assert(existsSync(versionDir), `Missing versions container: ${pkg}/version`);
	const versions = readdirSync(versionDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name);
	assert(versions.length > 0, `No versions found for ${pkg}`);

	for (const version of versions) {
		assert(
			version === "next" || SEMVER_RE.test(version),
			`Invalid package edition: ${pkg}/${version}`,
		);
		assert.equal(
			JSON.parse(readFileSync(new URL(`${pkg}/version/${version}/meta.json`, docs), "utf8"))
				.root,
			"version",
		);
	}

	const picked = defaultEdition(versions);
	assert(picked && SEMVER_RE.test(picked), `Default must be a released semver: ${pkg}`);
	packages[pkg] = {
		default: picked,
		versions,
		released: versions.filter((version) => SEMVER_RE.test(version)),
	};
}

const defaults = Object.fromEntries(
	Object.entries(packages).map(([pkg, info]) => [pkg, info.default]),
);

const pages = readdirSync(docs, { recursive: true }).filter((file) => /\.mdx?$/.test(file));
const paths = pages.map((file) =>
	`/docs/${file
		.replaceAll("\\", "/")
		.replace(/\.mdx?$/, "")
		.replace(/(?:^|\/)index$/, "")}`.replace(/\/$/, ""),
);

for (const path of [...paths, ...legacyDocsPaths, ...packageDirs.map((pkg) => `/docs/${pkg}`)]) {
	assert(
		existsSync(new URL(`${path.slice(1)}/index.html`, output)),
		`Missing prerender: ${path}`,
	);
	assert(!path.split("/").includes("main"), `Working main edition: ${path}`);
}

function stripCode(text) {
	return text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");
}

for (const file of pages) {
	const raw = readFileSync(new URL(file.replaceAll("\\", "/"), docs), "utf8");
	const stripped = stripCode(raw);
	for (const match of stripped.matchAll(
		/(?:\]\(\s*|\bhref=["'])(\/docs(?:\/[\w./-]*)?(?:\?[^"')\s#]*)?(?:#[^"')\s]*)?)/g,
	)) {
		const target = resolveLegacyOrPackagePath(match[1], defaults);
		const targetPath = (target.split(/[?#]/)[0] ?? target).replace(/\/+$/, "");
		assert(
			existsSync(new URL(`${targetPath.slice(1)}/index.html`, output)),
			`Broken documentation link in ${file}: ${targetPath}`,
		);
	}
}

for (const path of paths) {
	const html = readFileSync(new URL(`${path.slice(1)}/index.html`, output), "utf8");
	assert.equal(
		/<a\b[^>]*href="\/docs"[^>]*>(?:(?!<\/a>)[\s\S])*General docs/.test(html),
		docsScope(path, packageSlugs).kind !== "general",
		`General docs link must appear exactly in package scopes: ${path}`,
	);
	assert(
		/<a\b(?=[^>]*href="\/docs")(?=[^>]*data-active="true")(?=[^>]*aria-current="page")[^>]*>/.test(
			html,
		),
		`Docs navigation must stay active: ${path}`,
	);
}

for (const [pkg, info] of Object.entries(packages)) {
	const defaultHtml = readFileSync(
		new URL(`docs/${pkg}/version/${info.default}/index.html`, output),
		"utf8",
	);
	const buttons = [...defaultHtml.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(
		(match) => match[0],
	);
	assert(
		buttons.some((button) => button.replace(/<[^>]*>/g, "").trim() === `@packall/${pkg}`),
		`Missing native package dropdown: ${pkg}/${info.default}`,
	);
	assert(
		buttons.some((button) => button.replace(/<[^>]*>/g, "").trim() === info.default),
		`Missing native version dropdown: ${pkg}/${info.default}`,
	);

	const changelogHtml = readFileSync(new URL(`docs/${pkg}/changelog/index.html`, output), "utf8");
	const changelogButtons = [...changelogHtml.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(
		(match) => match[0],
	);
	assert(
		changelogButtons.some(
			(button) => button.replace(/<[^>]*>/g, "").trim() === `@packall/${pkg}`,
		),
		`Missing native package dropdown on changelog: ${pkg}`,
	);
	assert(
		!/<button\b[^>]*>\s*(?:\d+\.\d+\.\d+|Next)\s*<\/button>/.test(changelogHtml),
		`Package changelog must not render a version selector button: ${pkg}`,
	);
	for (const version of info.released) {
		assert(
			changelogHtml.includes(`id="${versionAnchor(version)}"`),
			`Missing changelog anchor #${versionAnchor(version)} for ${pkg}@${version}`,
		);
	}
}

assert(
	!readdirSync(output, { recursive: true }).some((file) =>
		/(?:^|[\\/])docs[\\/].*(?:^|[\\/])main(?:[\\/]|$)/.test(file),
	),
	"Stale main docs output",
);

const apiHtml = readFileSync(new URL("docs/api/index.html", output), "utf8");
assert(
	/<a\b[^>]*href="\/docs"[^>]*>(?:(?!<\/a>)[\s\S])*General docs/.test(apiHtml),
	"Deferred /docs/api must render in owning package layout",
);
assert(
	new RegExp(
		`<link\\b(?=[^>]*rel="canonical")(?=[^>]*href="[^"]*/docs/core/version/${packages.core.default}/integration")[^>]*>`,
	).test(apiHtml),
	"Deferred /docs/api must emit canonical link for core integration page",
);

const general = readFileSync(new URL("docs/index.html", output), "utf8");
assert(general.includes("Introduction"), "General introduction missing");
for (const [pkg, info] of Object.entries(packages)) {
	assert(
		general.includes(`href="/docs/${pkg}/version/${info.default}"`),
		`General sidebar must link straight to default edition: ${pkg}`,
	);
	assert(
		general.includes(`/docs/${pkg}/changelog`),
		`General sidebar missing package changelog link: ${pkg}`,
	);
}
assert(
	!/<button\b[^>]*>\s*(?:\d+\.\d+\.\d+|Next)\s*<\/button>/.test(general),
	"General docs have a version selector",
);
assert(!general.includes("[grid-area:tabs]"), "General docs must not render top LayoutTabs bar");

const index = readFileSync(new URL("api/search", output), "utf8");
for (const pkg of packageDirs) {
	assert(
		!index.includes(`"url":"/docs/${pkg}"`),
		`Bare package stub URL leaked into search index: /docs/${pkg}`,
	);
}

globalThis.fetch = async () =>
	new Response(index, { headers: { "Content-Type": "application/json" } });

const generalResults = await staticClient({
	from: "https://docs.test/general",
	tag: "general",
}).search("restricted network");
assert(
	generalResults.some((result) => result.url === "/docs"),
	"General search missing introduction",
);
assert(
	generalResults.every((result) => docsScope(result.url, packageSlugs).kind === "general"),
	"Package results leaked into general search",
);

const queries = Object.entries(packages).flatMap(([pkg, info]) =>
	info.versions.map((version) => ({ pkg, version })),
);
await Promise.all(
	queries.map(async ({ pkg, version }) => {
		const tag = `${pkg}/${version}`;
		const results = await staticClient({ from: `https://docs.test/${tag}`, tag }).search(
			pkg === "web" ? "browser" : pkg === "cli" ? "Options" : pkg,
		);
		assert(results.length > 0, `Empty search: ${tag}`);
		assert(
			results.every((result) => {
				const urlPath = result.url.split("#")[0] ?? result.url;
				return (
					urlPath === `/docs/${pkg}/version/${version}` ||
					urlPath.startsWith(`/docs/${pkg}/version/${version}/`) ||
					urlPath === `/docs/${pkg}/changelog`
				);
			}),
			`Cross-package or wrong-version search result: ${tag}`,
		);
	}),
);

await Promise.all(
	packageDirs.map(async (pkg) => {
		const results = await staticClient({ from: `https://docs.test/${pkg}`, tag: pkg }).search(
			"Changelog",
		);
		assert(
			results.some(
				(result) => (result.url.split("#")[0] ?? result.url) === `/docs/${pkg}/changelog`,
			),
			`Package tag search missing changelog: ${pkg}`,
		);
	}),
);

console.log(
	`Verified ${pages.length} pages, ${legacyDocsPaths.length} legacy paths and ${queries.length} independent package search contexts.`,
);
