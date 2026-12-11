import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Project } from "./fake-index.js";

const fixtureDir = fileURLToPath(new URL("__fixtures__/", import.meta.url));

const PAGES = new Set(["index.json", "index.html"]);

/** A project as `scripts/record-index.mjs` recorded it from pypi.org, with its JSON page. */
export const recorded = (name: string): Project => {
	const dir = join(fixtureDir, name);
	const files = new Map<string, Uint8Array<ArrayBuffer>>();
	for (const file of readdirSync(dir)) {
		if (!PAGES.has(file)) files.set(file, new Uint8Array(readFileSync(join(dir, file))));
	}
	return { page: readFileSync(join(dir, "index.json"), "utf8"), files };
};

/** A recorded project served from an index that speaks only PEP 503 HTML, with pypi.org's HTML page. */
export const recordedHtml = (name: string): Project => ({
	...recorded(name),
	name,
	page: readFileSync(join(fixtureDir, name, "index.html"), "utf8"),
});

type PageFile = Record<string, unknown> & { readonly filename: string };

/** `project` with each file entry of its page passed through `edit`, which drops one by returning nothing. */
const editFiles = (project: Project, edit: (file: PageFile) => PageFile | undefined): Project => {
	const page: { readonly files: ReadonlyArray<PageFile> } = JSON.parse(project.page);
	return {
		...project,
		page: JSON.stringify({ ...page, files: page.files.flatMap((file) => edit(file) ?? []) }),
	};
};

/**
 * A recorded project whose page lists only the files whose bytes were
 * recorded, for a run that downloads every file of a version it selects.
 */
export const servable = (name: string): Project => {
	const project = recorded(name);
	return editFiles(project, (file) => (project.files.has(file.filename) ? file : undefined));
};

/** `project` with a page that reports no PEP 658 sidecar for any file. */
export const withoutSidecars = (project: Project): Project =>
	editFiles(project, ({ "core-metadata": _, "dist-info-metadata": __, ...file }) => file);

/** `project` with a page that gives no file's `size`. */
export const withoutSizes = (project: Project): Project =>
	editFiles(project, ({ size: _, ...file }) => file);

/** `project` with a page that gives `filename`'s `size` as `size`. */
export const withSize = (project: Project, filename: string, size: number): Project =>
	editFiles(project, (file) => (file.filename === filename ? { ...file, size } : file));

/** `project` with a page that lists no wheel, so each version is read from its sdist. */
export const withoutWheels = (project: Project): Project =>
	editFiles(project, (file) => (file.filename.endsWith(".whl") ? undefined : file));

/** `project` with a page that lists no sdist, so each version is installed from its wheels alone. */
export const withoutSdists = (project: Project): Project =>
	editFiles(project, (file) => (file.filename.endsWith(".whl") ? file : undefined));

/**
 * `project` with a page that lists only `filenames`, each served as a few
 * stand-in bytes under their own sha256, for a run that downloads files whose
 * bytes were not recorded. Their sidecars are served as recorded.
 */
export const standingIn = (project: Project, filenames: ReadonlyArray<string>): Project => {
	const files = new Map(project.files);
	const edited = editFiles(project, (file) => {
		if (!filenames.includes(file.filename)) return undefined;
		const bytes = new TextEncoder().encode(`stand-in for ${file.filename}`);
		files.set(file.filename, bytes);
		const sha256 = createHash("sha256").update(bytes).digest("hex");
		return { ...file, hashes: { sha256 }, size: bytes.length };
	});
	return { ...edited, files };
};
