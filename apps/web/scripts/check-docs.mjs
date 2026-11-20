import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";

import { staticClient } from "fumadocs-core/search/client/orama-static";

import editions from "../content/package-editions.json" with { type: "json" };
import { docsPackage, legacyDocsPaths, stableDocsPath } from "../src/features/docs/versions.ts";

for (const [pkg, config] of Object.entries(editions)) {
	assert.notEqual(config.default, "next", `Default must be a released semver: ${pkg}`);
	assert(Object.hasOwn(config.editions, config.default), `Missing default edition: ${pkg}`);
	for (const [version, edition] of Object.entries(config.editions)) {
		assert(
			version === "next" || /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(version),
			`Invalid package edition: ${pkg}/${version}`,
		);
		for (const [target, exact] of Object.entries(edition.links)) {
			const targetConfig = Object.entries(editions).find(([name]) => name === target)?.[1];
			assert(
				targetConfig && Object.hasOwn(targetConfig.editions, exact),
				`Unknown cross-package edition: ${pkg}/${version} -> ${target}/${exact}`,
			);
		}
	}
}
const docs = new URL("../content/docs/", import.meta.url);
const output = new URL("../.output/public/", import.meta.url);
assert(
	!readdirSync(docs, { withFileTypes: true }).some(
		(entry) => entry.isDirectory() && (entry.name === "main" || /^\d/.test(entry.name)),
	),
	"Global or main documentation edition",
);
const pages = readdirSync(docs, { recursive: true }).filter((file) => /\.mdx?$/.test(file));
const paths = pages.map((file) =>
	`/docs/${file
		.replaceAll("\\", "/")
		.replace(/\.mdx?$/, "")
		.replace(/(?:^|\/)index$/, "")}`.replace(/\/$/, ""),
);
for (const path of [
	"/docs",
	...paths,
	...legacyDocsPaths,
	...Object.keys(editions).map((pkg) => `/docs/${pkg}`),
]) {
	assert(
		existsSync(new URL(`${path.slice(1)}/index.html`, output)),
		`Missing prerender: ${path}`,
	);
	assert(!path.split("/").includes("main"), `Working main edition: ${path}`);
}
for (const file of pages) {
	const text = readFileSync(new URL(file.replaceAll("\\", "/"), docs), "utf8");
	for (const match of text.matchAll(/(?:\]\(|\bhref=["'])(\/docs(?:\/[\w./-]*)?)/g)) {
		const target = stableDocsPath(match[1]);
		assert(
			existsSync(new URL(`${target.slice(1)}/index.html`, output)),
			`Broken documentation link in ${file}: ${target}`,
		);
	}
}
for (const path of paths) {
	const html = readFileSync(new URL(`${path.slice(1)}/index.html`, output), "utf8");
	assert.equal(
		/<a\b[^>]*href="\/docs"[^>]*>(?:(?!<\/a>)[\s\S])*General docs/.test(html),
		docsPackage(path) !== undefined,
		`General docs link must appear exactly in package scopes: ${path}`,
	);
	assert(
		/<a\b(?=[^>]*href="\/docs")(?=[^>]*data-active="true")(?=[^>]*aria-current="page")[^>]*>/.test(
			html,
		),
		`Docs navigation must stay active: ${path}`,
	);
}
for (const [pkg, config] of Object.entries(editions)) {
	const entries = [`docs/${pkg}/${config.default}/index.html`];
	for (const entry of entries) {
		const html = readFileSync(new URL(entry, output), "utf8");
		const buttons = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(
			(match) => match[0],
		);
		assert(
			buttons.some((button) => button.replace(/<[^>]*>/g, "").trim() === `@packall/${pkg}`),
			`Missing native package dropdown: ${entry}`,
		);
		assert(
			buttons.some((button) => button.replace(/<[^>]*>/g, "").trim() === config.default),
			`Missing native version dropdown: ${entry}`,
		);
	}
}
for (const [pkg, config] of Object.entries(editions)) {
	const folders = readdirSync(new URL(`${pkg}/`, docs), { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name);
	assert.deepEqual(
		folders.toSorted(),
		Object.keys(config.editions).toSorted(),
		`Catalog/folder mismatch: ${pkg}`,
	);
	assert.equal(
		JSON.parse(readFileSync(new URL(`${pkg}/meta.json`, docs), "utf8")).root,
		"package",
	);
	for (const version of folders) {
		assert.equal(
			JSON.parse(readFileSync(new URL(`${pkg}/${version}/meta.json`, docs), "utf8")).root,
			"version",
		);
		const snapshot = new URL(`${pkg}/${version}/snapshot.json`, docs);
		if (existsSync(snapshot)) {
			for (const [file, hash] of Object.entries(JSON.parse(readFileSync(snapshot, "utf8")))) {
				assert.equal(
					createHash("sha256")
						.update(readFileSync(new URL(`${pkg}/${version}/${file}`, docs)))
						.digest("hex"),
					hash,
					`Snapshot drift: ${pkg}/${version}/${file}`,
				);
			}
		}
	}
}
assert(
	!readdirSync(output, { recursive: true }).some((file) =>
		/(?:^|[\\/])docs[\\/].*(?:^|[\\/])main(?:[\\/]|$)/.test(file),
	),
	"Stale main docs output",
);
const index = readFileSync(new URL("api/search", output), "utf8");
const general = readFileSync(new URL("docs/index.html", output), "utf8");
assert(general.includes("Introduction"), "General introduction missing");
for (const pkg of Object.keys(editions)) {
	assert(general.includes(`href="/docs/${pkg}"`), `Missing native package navigation: ${pkg}`);
	assert(
		general.includes(`href="/docs/${pkg}/${editions[pkg].default}"`),
		`General sidebar must link straight to the default edition: ${pkg}`,
	);
}
assert(
	!/<button\b[^>]*>\s*\d+\.\d+\.\d+\s*<\/button>/.test(general),
	"General docs have a version selector",
);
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
	generalResults.every((result) => !/^\/docs\/[^/]+\/\d/.test(result.url)),
	"Package results in general search",
);
const queries = Object.entries(editions).flatMap(([pkg, config]) =>
	Object.keys(config.editions).map((version) => ({ pkg, version })),
);
await Promise.all(
	queries.map(async ({ pkg, version }) => {
		const tag = `${pkg}/${version}`;
		const results = await staticClient({ from: `https://docs.test/${tag}`, tag }).search(
			pkg === "web" ? "Changes" : pkg === "cli" ? "Options" : pkg,
		);
		assert(results.length > 0, `Empty search: ${tag}`);
		assert(
			results.every((result) => result.url.startsWith(`/docs/${pkg}/${version}`)),
			`Cross-package search: ${tag}`,
		);
	}),
);
console.log(
	`Verified ${pages.length} pages, ${legacyDocsPaths.length} legacy paths and ${queries.length} independent package search contexts.`,
);
