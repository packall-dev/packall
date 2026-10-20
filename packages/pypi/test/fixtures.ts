import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Project } from "./fake-index.js";

const fixtureDir = fileURLToPath(new URL("__fixtures__/", import.meta.url));

/** A project as `scripts/record-index.mjs` recorded it from pypi.org. */
export const recorded = (name: string): Project => {
	const dir = join(fixtureDir, name);
	const files = new Map<string, Uint8Array<ArrayBuffer>>();
	for (const file of readdirSync(dir)) {
		if (file !== "index.json") files.set(file, new Uint8Array(readFileSync(join(dir, file))));
	}
	return { page: readFileSync(join(dir, "index.json"), "utf8"), files };
};
