import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, sep, relative } from "node:path";

import { afterEach, expect, it } from "vitest";

import { captureDocs } from "../scripts/capture-docs";
import { nextApiDirectory } from "../scripts/next-docs";
import type { PackageEditions } from "../src/features/docs/versions";
import { editionLink } from "../src/features/docs/versions";

const temporary: string[] = [];
afterEach(() => {
	for (const directory of temporary.splice(0)) {
		if (!resolve(directory).startsWith(resolve(tmpdir()) + sep))
			throw new Error("Unsafe fixture path");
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
	const catalog: PackageEditions = {
		cli: {
			default: "1.6.2",
			editions: { "1.6.2": { links: { core: "2.3.0" } }, next: { links: { core: "2.4.1" } } },
		},
		core: { default: "2.4.1", editions: { "2.4.1": { links: {} }, "2.3.0": { links: {} } } },
	};
	put(join(web, "content/package-editions.json"), JSON.stringify(catalog));
	put(
		join(root, "packages/cli/package.json"),
		JSON.stringify({ name: "@packall/cli", version: "1.7.0" }),
	);
	put(join(web, "content/docs/core/2.3.0/index.mdx"), "Unchanged core history");
	const next = join(web, "content/docs/cli/next");
	put(join(next, "meta.json"), JSON.stringify({ title: "Next", root: "version" }));
	put(join(next, "api/index.mdx"), "Generated CLI API\n");
	const changelog = join(root, "packages/cli/CHANGELOG.md");
	put(changelog, "Original release notes\n");
	put(
		join(next, "index.mdx"),
		`---\ntitle: CLI\n---\n\n<Flags group="input" />\n\n<include>${relative(next, changelog)}</include>\n\n[Core](/docs/api/core/node)\n\n[Self](/docs/cli/next/api)\n`,
	);
	return { web, catalog, next, changelog };
}
it("generates only inside configured package next roots; main without next writes nothing", () => {
	const { web, catalog } = fixture();
	expect(nextApiDirectory(web, "core", catalog)).toBeUndefined();
	expect(existsSync(join(web, "content/docs/core/next"))).toBe(false);
	expect(nextApiDirectory(web, "cli", catalog)).toBe(join(web, "content/docs/cli/next/api"));
	const noNext = structuredClone(catalog);
	if (noNext.cli) delete noNext.cli.editions.next;
	expect(nextApiDirectory(web, "cli", noNext)).toBeUndefined();
});
it("captures complete CLI next to its manifest semver, freezes live content and keeps next editable", () => {
	const { web, catalog, next, changelog } = fixture();
	expect(captureDocs(web, "cli")).toBe("1.7.0");
	const edition = join(web, "content/docs/cli/1.7.0");
	const page = readFileSync(join(edition, "index.mdx"), "utf8");
	expect(page).toContain("--file");
	expect(page).toContain("Original release notes");
	expect(page).not.toMatch(/<Flags\s|<include>/);
	expect(page).toContain("/docs/core/2.4.1/api/node");
	expect(page).toContain("/docs/cli/1.7.0/api");
	expect(readFileSync(join(edition, "api/index.mdx"), "utf8")).toBe(
		readFileSync(join(next, "api/index.mdx"), "utf8"),
	);
	const updated: PackageEditions = JSON.parse(
		readFileSync(join(web, "content/package-editions.json"), "utf8"),
	);
	expect(updated.core).toEqual(catalog.core);
	expect(updated.cli?.default).toBe("1.7.0");
	expect(readFileSync(join(web, "content/docs/core/2.3.0/index.mdx"), "utf8")).toBe(
		"Unchanged core history",
	);
	expect(readFileSync(join(next, "index.mdx"), "utf8")).toContain("<Flags");
	put(changelog, "Changed later notes");
	put(join(next, "api/index.mdx"), "Changed later API");
	expect(readFileSync(join(edition, "index.mdx"), "utf8")).toBe(page);
	expect(readFileSync(join(edition, "api/index.mdx"), "utf8")).toBe("Generated CLI API\n");
	expect(existsSync(join(edition, "snapshot.json"))).toBe(true);
	expect(() => captureDocs(web, "cli")).toThrow("Refusing to overwrite");
});

it("rejects capture with cross-package next links before writing a snapshot", () => {
	const { web, catalog } = fixture();
	const next = catalog.cli?.editions.next;
	if (!next) throw new Error("Missing next fixture");
	next.links.core = "next";
	put(join(web, "content/package-editions.json"), JSON.stringify(catalog));
	expect(() => captureDocs(web, "cli")).toThrow("Pin core to a released edition");
	expect(existsSync(join(web, "content/docs/cli/1.7.0"))).toBe(false);
});

it("pins trailing-slash package links even after that package releases a new default", () => {
	const { web, next } = fixture();
	put(join(next, "guide.mdx"), "[Core](/docs/core/?view=api#node)\n");
	captureDocs(web, "cli");
	const file = join(web, "content/docs/cli/1.7.0/guide.mdx");
	const captured = readFileSync(file, "utf8");
	expect(captured).toBe("[Core](/docs/core/2.4.1?view=api#node)\n");
	const updated: PackageEditions = JSON.parse(
		readFileSync(join(web, "content/package-editions.json"), "utf8"),
	);
	const core = updated.core;
	if (!core) throw new Error("Missing core fixture");
	core.default = "3.0.0";
	core.editions["3.0.0"] = { links: {} };
	put(join(web, "content/package-editions.json"), JSON.stringify(updated));
	const href = /\]\((.*?)\)/.exec(captured)?.[1];
	if (!href) throw new Error("Missing captured link");
	expect(editionLink(href, "/docs/cli/1.7.0", updated)).toBe(href);
	expect(readFileSync(file, "utf8")).toBe(captured);
});
