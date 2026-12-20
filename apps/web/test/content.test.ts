import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

import { it, expect } from "vitest";

import {
	visibleFiles,
	contentMode,
	contentOutput,
	collectionGlobs,
	contentSources,
} from "../scripts/content";

it("selects MDX imports before compilation, including when every post is a draft", ({
	onTestFinished,
}) => {
	const dir = mkdtempSync(join(tmpdir(), "packall-posts-"));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	const draft = join(dir, "draft.mdx");
	writeFileSync(draft, "---\r\ndraft: true\r\n---\r\nBody");
	writeFileSync(join(dir, "picture.svg"), "<svg/>");
	expect(visibleFiles(dir, false)).toEqual([]);
	expect(visibleFiles(dir, true)).toEqual(["draft.mdx"]);
	writeFileSync(join(dir, "control.mdx"), "---\ntitle: Control\n---\n");
	expect(visibleFiles(dir, false)).toEqual(["control.mdx"]);
	expect(contentSources(visibleFiles(dir, false), [], "public")).toBe(
		'@source "../../content/docs/control.mdx";',
	);
	writeFileSync(draft, "---\ndraft: false\n---\n");
	expect(visibleFiles(dir, false).toSorted()).toEqual(["control.mdx", "draft.mdx"]);
	writeFileSync(draft, '---\ndraft: "false"\n---\n');
	expect(() => visibleFiles(dir, false)).toThrow(/boolean/);
});

it("only converts native path separators in visible files", ({ onTestFinished }) => {
	const dir = mkdtempSync(join(tmpdir(), "packall-paths-"));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "nested"));
	writeFileSync(join(dir, "nested", "draft.mdx"), "---\ndraft: true\n---\n");
	writeFileSync(join(dir, "nested", "post.mdx"), "Published");
	expect(visibleFiles(dir, false)).toEqual(["nested/post.mdx"]);
});

it.skipIf(sep !== "/")("rejects a literal backslash that aliases a draft", ({ onTestFinished }) => {
	const dir = mkdtempSync(join(tmpdir(), "packall-paths-"));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "nested"));
	writeFileSync(join(dir, "nested", "draft.mdx"), "---\ndraft: true\n---\n");
	writeFileSync(join(dir, "nested\\draft.mdx"), "Published");
	expect(() => visibleFiles(dir, false)).toThrow("Unsupported content path");
});

it("keeps deployed builds and ordinary previews public", () => {
	const development = { mode: "development", command: "serve" } as const;
	const local = { mode: "local-drafts", command: "build" } as const;
	expect(contentMode(development, {})).toBe("development");
	expect(contentMode({ ...development, isPreview: true }, {})).toBe("public");
	expect(contentMode({ ...development, command: "build" }, {})).toBe("public");
	expect(contentMode(local, {})).toBe("draft-preview");
	for (const env of [
		{ VERCEL_ENV: "preview" },
		{ VERCEL_TARGET_ENV: "production" },
		{ VERCEL: "1" },
		{ CI: "true" },
		{ NITRO_PRESET: "vercel" },
	]) {
		expect(contentMode(development, env)).toBe("public");
		expect(() => contentMode(local, env)).toThrow("local only");
	}
});

it("uses a nonmatching literal for an empty build and a live glob only during development", () => {
	const code = 'files: ["__visible_files__"]';
	expect(collectionGlobs(code, [], "public")).toBe('files: ["__empty__"]');
	expect(collectionGlobs(code, ["first.mdx"], "public")).toBe('files: ["first.mdx"]');
	expect(collectionGlobs(code, [], "development")).toBe('files: ["**/*.{md,mdx}"]');
	expect(contentOutput("public")).toEqual({ vite: {}, nitro: {} });
	expect(contentOutput("draft-preview").nitro.output?.dir).toBe(".drafts/output");
});
