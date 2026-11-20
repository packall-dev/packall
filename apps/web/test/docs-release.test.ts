import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, sep, relative } from "node:path";

import { afterEach, expect, it } from "vitest";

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

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "packall-docs-release-"));
	temporary.push(root);
	const web = join(root, "apps/web");
	put(
		join(root, "packages/cli/package.json"),
		JSON.stringify({ name: "@packall/cli", version: "1.7.0" }),
	);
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

it("captures versions/next to manifest semver, freezes Flags/includes, pins next links, and keeps next editable", () => {
	const { web, next, snippet } = fixture();
	expect(captureDocs(web, "cli")).toBe("1.7.0");

	const edition = join(web, "content/docs/cli/versions/1.7.0");
	const page = readFileSync(join(edition, "index.mdx"), "utf8");
	expect(page).toContain("--file");
	expect(page).toContain("className=");
	expect(page).not.toContain(' class="');
	expect(page).toContain("Original included note");
	expect(page).not.toMatch(/<Flags\b|<include\b/);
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
});
