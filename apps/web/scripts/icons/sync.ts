import { writeFile } from "node:fs/promises";

import { z } from "zod";

import type { Artwork } from "./catalog.ts";
import { fingerprint, requestedIds } from "./catalog.ts";
import { extract } from "./extract.ts";
import { displays } from "./registrations.ts";

const revision = "37a9513482d1f95f18c0b26de053968549bef3bd";
const root = `https://raw.githubusercontent.com/iconify/icon-sets/${revision}/`;

async function read(url: string): Promise<unknown> {
	const response = await fetch(url, { redirect: "error" });
	if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
	return response.json();
}

const ids = requestedIds(displays);
const index = z.record(z.string(), z.unknown()).parse(await read(root + "collections.json"));
const catalog: Record<string, Artwork> = {};
// Only the pinned upstream index supplies paths. Plugin IDs select entries by equality.
for (const prefix of Object.keys(index)) {
	if (!/^[a-z0-9-]+$/.test(prefix) || !ids.some((id) => id.startsWith(prefix + ":"))) continue;
	const source = `${root}json/${prefix}.json`;
	// oxlint-disable-next-line no-await-in-loop -- keep only one upstream collection in memory.
	Object.assign(catalog, extract(await read(source), source, ids));
}
for (const id of ids) {
	const artwork = catalog[id];
	if (!artwork) throw new Error(`Unknown Iconify ID ${id} in ${revision}`);
	console.log(id, fingerprint(id, artwork));
}
await writeFile(new URL("catalog.json", import.meta.url), JSON.stringify(catalog));
