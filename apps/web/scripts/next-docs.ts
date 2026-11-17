import { existsSync } from "node:fs";
import { join } from "node:path";

import type { PackageEditions } from "../src/features/docs/versions";

export function nextApiDirectory(webRoot: string, pkg: string, catalog: PackageEditions) {
	if (!catalog[pkg]?.editions.next) return undefined;
	const root = join(webRoot, "content/docs", pkg, "next");
	if (!existsSync(join(root, "meta.json")) || !existsSync(join(root, "index.mdx")))
		throw new Error(`Configure ${pkg}/next before generating its APIs`);
	return join(root, "api");
}
