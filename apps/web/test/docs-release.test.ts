import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, sep, relative } from "node:path";

import { defineDocs } from "fumadocs-mdx/config";
import { dynamic } from "fumadocs-mdx/runtime/dynamic";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { createElement } from "react";

import { captureDocs } from "../scripts/capture-docs";

const temporary: string[] = [];
afterEach(() => {
	for (const directory of temporary.splice(0)) {
		if (!resolve(directory).startsWith(resolve(tmpdir()) + sep)) {
			throw new Error("Unsafe fixture path");
		}
		rmSync(directory, { recursive: true, force: true });
	}
});

function put(file: string, text: string) {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
}

function stageCli(web: string, version: string) {
	const cli = resolve(web, "../../packages/cli");
	put(
		join(cli, "package.json"),
		JSON.stringify({
			name: "@packall/cli",
			version,
			bin: { packall: "./bin.ts" },
			exports: {
				".": { "@packall/dev.src": "./index.ts" },
				"./bin": { "@packall/dev.src": "./bin.ts" },
				"./package.json": "./package.json",
				"./packall.config.schema.json": "./packall.config.schema.json",
			},
		}),
	);
	const schema =
		JSON.stringify(
			{
				$schema: "https://json-schema.org/draft/2020-12/schema",
				title: `Test schema for ${version}`,
			},
			null,
			2,
		) + "\n";
	put(join(cli, "packall.config.schema.json"), schema);
	return schema;
}

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "packall-docs-release-"));
	temporary.push(root);
	const web = join(root, "apps/web");
	stageCli(web, "1.7.0");
	put(
		join(web, "content/docs/cli/meta.json"),
		JSON.stringify({ root: "package", title: "@packall/cli" }),
	);
	put(
		join(web, "content/docs/core/meta.json"),
		JSON.stringify({ root: "package", title: "@packall/core" }),
	);
	put(
		join(web, "content/docs/core/versions/2.4.1/meta.json"),
		JSON.stringify({ root: "version", title: "2.4.1" }),
	);
	put(join(web, "content/docs/core/versions/2.4.1/index.mdx"), "Released core\n");

	const next = join(web, "content/docs/cli/versions/next");
	put(
		join(next, "meta.json"),
		JSON.stringify({
			title: "Next",
			root: "version",
			pages: ["...", "[Changelog](/docs/cli/changelog)"],
		}),
	);
	put(join(next, "api/index.mdx"), "Generated CLI API\n");
	const snippet = join(root, "packages/cli/NOTE.md");
	put(snippet, "Original included note\n");
	put(
		join(next, "index.mdx"),
		`---
title: CLI
---

<Flags group="input" />

<PluginFlags />

<include>${relative(next, snippet)}</include>

[Core](/docs/core/versions/next/api/node?from=cli#layers)

[Self](/docs/cli/versions/next/api#run)

Inline \`[Stay](/docs/cli/versions/next/api)\`

\`\`\`md
[Code](/docs/cli/versions/next/api)
\`\`\`
`,
	);
	return { web, next, snippet };
}

async function compilePage(dir: string, path: string) {
	const renderer = await dynamic(
		{ docs: defineDocs({ dir }) },
		{ root: dir, environment: "test" },
	);
	const [page] = await renderer.doc("docs", dir, [
		{ info: { path, fullPath: join(dir, path) }, data: { title: path } },
	]);
	if (!page) throw new Error(`Missing ${path}`);
	return page.load();
}

it("captures versions/next to manifest semver, freezes Flags/includes, pins next links, and keeps next editable", () => {
	const { web, next, snippet } = fixture();
	expect(captureDocs(web, "cli")).toBe("1.7.0");

	const edition = join(web, "content/docs/cli/versions/1.7.0");
	const page = readFileSync(join(edition, "index.mdx"), "utf8");
	expect(page).toContain("--file");
	expect(page).toContain("className=");
	expect(page).not.toContain(' class="');
	expect(page).toContain("Original included note");
	expect(page).toContain("--npm:optional");
	expect(page).not.toMatch(/<Flags\b|<PluginFlags\b|<include\b/);
	expect(page).toContain("[Core](/docs/core/versions/2.4.1/api/node?from=cli#layers)");
	expect(page).toContain("[Self](/docs/cli/versions/1.7.0/api#run)");
	expect(page).toContain("Inline `[Stay](/docs/cli/versions/next/api)`");
	expect(page).toContain("[Code](/docs/cli/versions/next/api)");

	const meta = JSON.parse(readFileSync(join(edition, "meta.json"), "utf8"));
	expect(meta.title).toBe("1.7.0");
	expect(meta.root).toBe("version");
	expect(meta.pages).toEqual(["...", "[Changelog](/docs/cli/changelog#170)"]);

	expect(readFileSync(join(edition, "api/index.mdx"), "utf8")).toBe(
		readFileSync(join(next, "api/index.mdx"), "utf8"),
	);
	expect(readFileSync(join(next, "index.mdx"), "utf8")).toContain("<Flags");

	put(snippet, "Changed later note\n");
	put(join(next, "api/index.mdx"), "Changed later API\n");
	expect(readFileSync(join(edition, "index.mdx"), "utf8")).toBe(page);
	expect(readFileSync(join(edition, "api/index.mdx"), "utf8")).toBe("Generated CLI API\n");
	expect(existsSync(join(edition, "snapshot.json"))).toBe(false);
	expect(() => captureDocs(web, "cli")).toThrow("Refusing to overwrite");
});

it.each([
	["index.mdx", "**Since** next"],
	["index.mdx", "### descriptors\n\n**Since** 0.2.0\n\n- **Since** next — `registry.routing`"],
	["node.mdx", "#### Registry.Service\n\n**Since** next"],
	["node.mdx", "**Since** 0.1.0\n\n- **Since** next — `metadata`"],
	["index.mdx", "**Since** @next"],
])("rejects unresolved history in %s before any schema or edition writes (%s)", (file, content) => {
	const { web, next } = fixture();
	put(join(next, "api", file), content);
	expect(() => captureDocs(web, "cli")).toThrow(`Unresolved API history in cli/api/${file}`);
	expect(existsSync(join(web, "public/schemas"))).toBe(false);
	expect(existsSync(join(web, "content/docs/cli/versions/1.7.0"))).toBe(false);
});

it("checks only the captured package's API labels and ignores examples", () => {
	const { web, next } = fixture();
	put(join(web, "content/docs/core/versions/next/api/index.mdx"), "**Since** next");
	put(join(next, "guide.mdx"), "**Since** next");
	put(
		join(next, "api/index.mdx"),
		"### cli\n\n**Since** 0.0.1\n\n- **Since** 0.2.0 — `options`\n\n```md\n**Since** next\n```\n",
	);
	expect(captureDocs(web, "cli")).toBe("1.7.0");
});

it.each(["", "#### descriptors.Options\n\n**Since** 0.2.0\n"])(
	"rejects entries missing their own history even with nested labels (%s)",
	(nested) => {
		const { web, next } = fixture();
		put(
			join(next, "api/index.mdx"),
			`### cli\n\n**Since** 0.0.1\n\n### descriptors\n${nested}`,
		);
		expect(() => captureDocs(web, "cli")).toThrow(
			"Missing API history in cli/api/index.mdx for descriptors",
		);
		expect(existsSync(join(web, "public/schemas"))).toBe(false);
		expect(existsSync(join(web, "content/docs/cli/versions/1.7.0"))).toBe(false);
	},
);

it.each(["", " \t\r\n"])("rejects an empty CLI reference before any writes (%j)", (content) => {
	const { web, next } = fixture();
	put(join(next, "api/index.mdx"), content);
	expect(() => captureDocs(web, "cli")).toThrow("Empty generated API for cli/api/index.mdx");
	expect(existsSync(join(web, "public/schemas"))).toBe(false);
	expect(existsSync(join(web, "content/docs/cli/versions/1.7.0"))).toBe(false);
});

it("requires every module page of the captured package, including core/node", () => {
	const { web, next } = fixture();
	put(join(next, "api/index.mdx"), "### cli\n\n**Since** next");
	put(
		resolve(web, "../../packages/core/package.json"),
		JSON.stringify({
			version: "2.5.0",
			exports: {
				".": { "@packall/dev.src": "./src/index.ts" },
				"./node": { "@packall/dev.src": "./src/node/index.ts" },
			},
		}),
	);
	const core = join(web, "content/docs/core/versions/next");
	put(join(core, "meta.json"), "{}");
	put(join(core, "api/index.mdx"), "### Layout\n\n**Since** 0.1.0");
	expect(() => captureDocs(web, "core")).toThrow("Missing generated API for core/api/node.mdx");
	expect(existsSync(join(web, "content/docs/core/versions/2.5.0"))).toBe(false);
	expect(existsSync(join(web, "public/schemas"))).toBe(false);
	put(join(core, "api/node.mdx"), "### currentPlatform\n\n**Since** 0.5.0");
	expect(captureDocs(web, "core")).toBe("2.5.0");
});

it("requires a generated API before capture except for the rename-only shim", () => {
	const { web, next } = fixture();
	rmSync(join(next, "api/index.mdx"));
	expect(() => captureDocs(web, "cli")).toThrow("Missing generated API for cli");
	expect(existsSync(join(web, "public/schemas"))).toBe(false);
	put(
		resolve(web, "../../packages/registry-npm/package.json"),
		JSON.stringify({
			version: "1.7.0",
			exports: { ".": { "@packall/dev.src": "./index.ts" } },
		}),
	);
	put(join(web, "content/docs/registry-npm/versions/next/meta.json"), "{}");
	expect(captureDocs(web, "registry-npm")).toBe("1.7.0");
});

describe("shim changelog", () => {
	const source = resolve(import.meta.dirname, "../content/docs/registry-npm");
	// Fumadocs imports its MDX compiler and plugins on the first compile. On a busy machine that
	// takes longer than the test's time limit and the default 10-second hook limit.
	beforeAll(() => compilePage(source, "versions/next/index.mdx"), 30_000);

	it("links a shim release to its own changelog even when npm releases a different version", async () => {
		const { web } = fixture();
		const shim = join(web, "content/docs/registry-npm");
		for (const file of ["changelog.mdx", "versions/next/meta.json"]) {
			put(join(shim, file), readFileSync(join(source, file), "utf8"));
		}
		const packages = resolve(web, "../../packages");
		put(join(packages, "registry-npm/package.json"), JSON.stringify({ version: "0.7.1" }));
		put(
			join(packages, "registry-npm/CHANGELOG.md"),
			"# Shim\n\n## 0.7.1\n\nShim patch\n\n## 0.7.0\n\nRename notice\n\n## 0.6.0\n\nPrior release\n",
		);
		put(
			join(packages, "npm/CHANGELOG.md"),
			"# npm\n\n## 0.8.0\n\nnpm minor\n\n## 0.7.0\n\nBackend changes\n",
		);

		captureDocs(web, "registry-npm");
		const meta = JSON.parse(readFileSync(join(shim, "versions/0.7.1/meta.json"), "utf8"));
		expect(meta.pages).toContain("[Changelog](/docs/registry-npm/changelog#071)");
		const { body } = await compilePage(shim, "changelog.mdx");
		const html = renderToStaticMarkup(createElement(body));
		expect(html).toContain('id="071"');
		expect(html).toContain("Shim patch");
		expect(html).toContain("Rename notice");
		expect(html).toContain('id="060"');
		expect(html).not.toContain('id="080"');
	});
});

it("rejects capture when a cross-package versions/next link targets an unreleased package", () => {
	const { web, next } = fixture();
	put(
		join(web, "content/docs/registry-npm/meta.json"),
		JSON.stringify({ root: "package", title: "@packall/registry-npm" }),
	);
	put(
		join(web, "content/docs/registry-npm/versions/next/meta.json"),
		JSON.stringify({ root: "version", title: "Next" }),
	);
	put(join(next, "guide.mdx"), "[Registry](/docs/registry-npm/versions/next)\n");
	expect(() => captureDocs(web, "cli")).toThrow("Missing released edition for registry-npm");
	expect(existsSync(join(web, "public/schemas"))).toBe(false);
});

it("retains exact CLI schemas and advances latest only for a newer stable CLI", () => {
	const { web } = fixture();
	const path = (version: string) => join(web, "public/schemas", version, "config.json");
	const read = (version: string) => readFileSync(path(version), "utf8");
	const capture = (version: string) => {
		const bytes = stageCli(web, version);
		captureDocs(web, "cli");
		expect(read(version)).toBe(bytes);
		return bytes;
	};

	const preview = capture("1.9.0-beta.1");
	expect(existsSync(path("latest"))).toBe(false);
	const first = capture("1.9.0");
	expect(read("latest")).toBe(first);
	capture("2.0.0-rc.1");
	expect(read("latest")).toBe(first);
	// A capture interrupted before writing config.json leaves only its directory.
	mkdirSync(dirname(path("3.0.0")));
	const newest = capture("1.10.0");
	expect(read("latest")).toBe(newest);
	capture("1.9.1");
	expect(read("latest")).toBe(newest);
	expect(read("1.9.0")).toBe(first);
	expect(read("1.9.0-beta.1")).toBe(preview);
});

it("refuses different bytes at an exact URL before writing the edition or latest", () => {
	const { web } = fixture();
	const exact = join(web, "public/schemas/1.7.0/config.json");
	const original = stageCli(web, "1.7.0").trimEnd();
	put(exact, original);
	expect(() => captureDocs(web, "cli")).toThrow(
		"Refusing to overwrite schemas/1.7.0/config.json",
	);
	expect(readFileSync(exact, "utf8")).toBe(original);
	expect(existsSync(join(web, "public/schemas/latest/config.json"))).toBe(false);
	expect(existsSync(join(web, "content/docs/cli/versions/1.7.0"))).toBe(false);
});

it("keeps the previous stable CLI number unpublished in pre mode", () => {
	const { web } = fixture();
	put(resolve(web, "../../.changeset/pre.json"), JSON.stringify({ mode: "pre", tag: "beta" }));
	expect(() => captureDocs(web, "cli")).toThrow("Cannot capture a stable CLI schema");
	expect(existsSync(join(web, "public/schemas"))).toBe(false);
});
