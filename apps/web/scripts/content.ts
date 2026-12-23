import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";

import { frontmatter } from "fumadocs-core/content/md/frontmatter";
import type { ConfigEnv } from "vite";
import { z } from "zod";

export function contentMode(config: ConfigEnv, env: Record<string, string | undefined>) {
	const { mode, command, isPreview } = config;
	const deployed = Boolean(
		env.VERCEL || env.VERCEL_ENV || env.VERCEL_TARGET_ENV || env.CI || env.NITRO_PRESET,
	);
	if (mode === "local-drafts") {
		if (deployed) throw new Error("Draft previews are local only");
		return "draft-preview";
	}
	return !deployed && command === "serve" && !isPreview && mode === "development"
		? "development"
		: "public";
}

const visibility = z.object({ draft: z.boolean().optional() });

export function visibleFiles(dir: string, includeDrafts: boolean) {
	return readdirSync(dir, { recursive: true, encoding: "utf8" }).flatMap((file) => {
		if (!/\.mdx?$/.test(file)) return [];
		const isDraft = () =>
			visibility.parse(frontmatter(readFileSync(join(dir, file), "utf8")).data).draft;
		if (!includeDrafts && isDraft()) return [];

		const path = file.replaceAll(sep, "/");
		// Fumadocs passes these names to import.meta.glob. A wildcard could pull in an excluded sibling.
		if (!/^[a-zA-Z0-9_./-]+$/.test(path)) throw new Error(`Unsupported content path: ${path}`);
		return path;
	});
}

type ContentMode = ReturnType<typeof contentMode>;

export function contentSources(docs: string[], blog: string[], mode: ContentMode) {
	if (mode === "development") return '@source "../../content";';
	return [
		...docs.map((file) => `@source "../../content/docs/${file}";`),
		...blog.map((file) => `@source "../../content/blog/${file}";`),
	].join("\n");
}

export function contentOutput(mode: ContentMode) {
	if (mode !== "draft-preview") return { vite: {}, nitro: {} };
	return {
		vite: { cacheDir: ".drafts/cache", build: { outDir: ".drafts/dist" } },
		nitro: { buildDir: ".drafts/nitro", output: { dir: ".drafts/output" } },
	};
}

export function collectionGlobs(code: string, files: string[], mode: ContentMode) {
	const globs = mode === "development" ? ["**/*.{md,mdx}"] : files;
	return code.replace(
		/\[\s*"__visible_files__"\s*\]/,
		JSON.stringify(globs.length ? globs : ["__empty__"]),
	);
}
