import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const outDir = path.join(repoRoot, "apps/web/content/docs/changelog");
const packagesDir = path.join(repoRoot, "packages");
const packageDirs = [
	...(await readdir(packagesDir, { withFileTypes: true }))
		.filter((entry) => entry.isDirectory())
		.map((entry) => `packages/${entry.name}`)
		.toSorted(),
	"apps/web",
];

const pages = await Promise.all(
	packageDirs.map(async (dir) => {
		const manifest = JSON.parse(
			await readFile(path.join(repoRoot, dir, "package.json"), "utf8"),
		);
		const changelog = await readFile(path.join(repoRoot, dir, "CHANGELOG.md"), "utf8");
		const heading = `# ${manifest.name}`;

		if (changelog.split(/\r?\n/, 1)[0] !== heading) {
			throw new Error(`expected ${heading} in ${dir}/CHANGELOG.md`);
		}

		return {
			name: manifest.name,
			slug: manifest.name.split("/").at(-1),
			entries: changelog.slice(changelog.indexOf("\n") + 1),
		};
	}),
);

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

await Promise.all([
	writeFile(
		path.join(outDir, "index.mdx"),
		`---
title: Changelog
description: Release notes for the website and packages.
---

Each part of packall has its own release history:

${pages.map(({ name, slug }) => `- [\`${name}\`](/docs/changelog/${slug})`).join("\n")}
`,
	),
	...pages.map(({ name, slug, entries }) =>
		writeFile(
			path.join(outDir, `${slug}.mdx`),
			`---
title: "${name}"
description: "Release notes for ${name}."
---
${entries}`,
		),
	),
]);

console.log(`changelog: wrote ${pages.length + 1} files to content/docs/changelog`);
