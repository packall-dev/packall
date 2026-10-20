// Records the Simple API pages, metadata sidecars and files the tests serve
// from memory, and is the only thing in this package that talks to pypi.org.
// Run it to add a version or a file to the recorded set, never to refresh one
// already recorded.
//
// `projects.json` lists, per project, the versions whose files the index page
// keeps, the files whose bytes are kept, and the files whose metadata sidecar
// is kept. A page is trimmed to those versions, and each file entry it keeps is
// the index's own, unchanged. A file already recorded is not fetched again, and
// a page that holds every listed version is not either. A page that gains a
// version keeps its recorded entries and `_last-serial`, so every hash in it
// dates from the day its file was recorded.
//
// Format what it writes with `pnpm exec oxfmt packages/pypi/test/__fixtures__`.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const INDEX = "https://pypi.org/simple/";
const ACCEPT = "application/vnd.pypi.simple.v1+json";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, "..", "test", "__fixtures__");

const wanted = JSON.parse(await readFile(join(fixtureDir, "projects.json"), "utf8"));

await Promise.all(Object.entries(wanted).map(([name, spec]) => record(name, spec)));

async function record(name, { versions, files, metadata }) {
	const dir = join(fixtureDir, name);
	await mkdir(dir, { recursive: true });
	const page = await recordPage(name, versions, join(dir, "index.json"));
	await Promise.all([
		...files.map(async (filename) => {
			const entry = entryOf(page, name, filename);
			await capture(join(dir, filename), entry.url, entry.hashes.sha256);
		}),
		...metadata.map(async (filename) => {
			const entry = entryOf(page, name, filename);
			// `core-metadata` is `false` for a file with no sidecar.
			const sha256 = entry["core-metadata"]?.sha256;
			if (sha256 === undefined) throw new Error(`${name}: ${filename} has no sidecar`);
			await capture(join(dir, `${filename}.metadata`), `${entry.url}.metadata`, sha256);
		}),
	]);
}

/** The recorded page, with any version it does not hold yet added from the index. */
async function recordPage(name, versions, file) {
	const recorded = existsSync(file)
		? JSON.parse(await readFile(file, "utf8"))
		: { versions: [], files: [] };
	const missing = versions.filter((version) => !recorded.versions.includes(version));
	if (missing.length === 0) return recorded;

	const page = trim(await fetchPage(name), name, versions, recorded);
	await writeFile(file, `${JSON.stringify(page, null, "\t")}\n`);
	console.log(`${name}: ${missing.join(", ")}`);
	return page;
}

function entryOf(page, name, filename) {
	const entry = page.files.find((file) => file.filename === filename);
	if (entry === undefined) throw new Error(`${name}: ${filename} is not on the page`);
	return entry;
}

async function fetchPage(name) {
	const response = await fetch(`${INDEX}${name}/`, { headers: { accept: ACCEPT } });
	if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
	return response.json();
}

/**
 * Writes what `url` serves to `file`, once, after checking it against the
 * index's hash. A file already recorded is checked and not fetched again.
 */
async function capture(file, url, sha256) {
	if (existsSync(file)) {
		check(await readFile(file), file, sha256);
		return;
	}
	const response = await fetch(url);
	if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
	const bytes = new Uint8Array(await response.arrayBuffer());
	check(bytes, url, sha256);
	await writeFile(file, bytes);
	console.log(url);
}

function check(bytes, source, sha256) {
	const digest = createHash("sha256").update(bytes).digest("hex");
	if (digest !== sha256) throw new Error(`${source}: sha256 ${digest}, the index says ${sha256}`);
}

/** The page with the recorded files, then the files of each listed version new to it. */
function trim(page, name, versions, recorded) {
	for (const version of versions) {
		if (!page.versions.includes(version)) {
			throw new Error(`${name}: no version ${version} published`);
		}
	}
	const fresh = page.files.filter((file) => {
		const version = versionOf(file.filename);
		return versions.includes(version) && !recorded.versions.includes(version);
	});
	return {
		...page,
		// A page already recorded keeps the serial it was recorded with.
		meta: recorded.meta ?? page.meta,
		files: [...recorded.files, ...fresh],
		versions: page.versions.filter((version) => versions.includes(version)),
	};
}

/** `requests-2.32.3-py3-none-any.whl` and `requests-2.32.3.tar.gz` are both 2.32.3. */
function versionOf(filename) {
	if (filename.endsWith(".whl")) return filename.split("-")[1];
	const stem = filename.replace(/\.(tar\.gz|zip)$/, "");
	return stem.slice(stem.lastIndexOf("-") + 1);
}
