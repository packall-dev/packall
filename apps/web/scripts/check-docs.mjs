import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";

import { staticClient } from "fumadocs-core/search/client/orama-static";

const docs = new URL("../content/docs/", import.meta.url);
const output = new URL("../.output/public/", import.meta.url);
const pages = readdirSync(docs, { recursive: true }).filter((file) => /\.mdx?$/.test(file));
for (const file of pages) {
	const path = `docs/${file
		.replaceAll("\\", "/")
		.replace(/\.mdx?$/, "")
		.replace(/\/index$/, "")}`;
	assert(existsSync(new URL(`${path}/index.html`, output)), `Missing prerender: ${path}`);
}
for (const file of pages.filter(
	(entry) => entry.startsWith("0.6.0") || /api[\\/][^\\/]+[\\/]0\.6\.0/.test(entry),
)) {
	const legacy = `docs/${file
		.replaceAll("\\", "/")
		.replace(/\.mdx?$/, "")
		.replace(/\/index$/, "")
		.replace(/^0\.6\.0\/?/, "")
		.replace("/0.6.0", "")}`.replace(/\/$/, "");
	assert(existsSync(new URL(`${legacy}/index.html`, output)), `Missing legacy route: ${legacy}`);
}
const index = readFileSync(new URL("api/search", output), "utf8");
globalThis.fetch = async () =>
	new Response(index, { headers: { "Content-Type": "application/json" } });
await Promise.all(
	[
		["0.6.0", "Introduction", "/docs/0.6.0"],
		["main", "Introduction", "/docs/main"],
		...["core", "registry-npm", "cli"].flatMap((name) =>
			["main", "0.6.0"].map((version) => [
				`api/${name}/${version}`,
				name,
				`/docs/api/${name}/${version}`,
			]),
		),
	].map(async ([tag, query, prefix]) => {
		const results = await staticClient({ from: `https://docs.test/${tag}`, tag }).search(query);
		assert(results.length > 0, `Empty search results: ${tag}`);
		assert(
			results.every((result) => result.url.startsWith(prefix)),
			`Search escaped edition: ${tag}`,
		);
	}),
);
console.log(`Verified ${pages.length} prerendered pages and 8 scoped static search queries.`);
