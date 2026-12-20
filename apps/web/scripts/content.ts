import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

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
	return readdirSync(dir, { recursive: true, encoding: "utf8" })
		.filter((file) => /\.mdx?$/.test(file))
		.filter(
			(file) =>
				includeDrafts ||
				!visibility.parse(frontmatter(readFileSync(join(dir, file), "utf8")).data).draft,
		)
		.map((file) => {
			const path = file.replaceAll("\\", "/");
			// Fumadocs passes these names to import.meta.glob. A wildcard could pull in an excluded sibling.
			if (!/^[a-zA-Z0-9_./-]+$/.test(path))
				throw new Error(`Unsupported content path: ${path}`);
			return path;
		});
}
