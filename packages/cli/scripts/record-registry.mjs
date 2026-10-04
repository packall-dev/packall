// Records the packuments the conformance suite replays, and is the only thing
// in this repository that talks to npmjs. Run it to add a package to the replay
// set, never to absorb a change in what the tool produces: CONTRIBUTING says
// what to do instead, and why re-fetching moves closures on its own.
//
// Each packument is trimmed to the versions the suite's `packages.json` lists.
// A floating range in one of them — `csstype: "^3.0.2"` — resolves against the
// registry as it was on the day of recording, so re-recording can pull in a
// different version, and the closure it belongs to has to be relisted with it.

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REGISTRY = "https://registry.npmjs.org/";
const ACCEPT = "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, "..", "e2e", "conformance", "__fixtures__", "registry");

/** The registry addresses a scoped package with an encoded slash. */
const encodeName = (name) =>
	name.startsWith("@") ? name.replace("/", "%2f") : encodeURIComponent(name);

/** `@types/react` is one file, not a directory named `@types`. */
const fileNameFor = (name) => `${name.replace("/", "__")}.json`;

const wanted = JSON.parse(
	await readFile(join(here, "..", "e2e", "conformance", "__fixtures__", "packages.json"), "utf8"),
);

await mkdir(fixtureDir, { recursive: true });

await Promise.all(Object.entries(wanted).map(([name, versions]) => record(name, versions)));

async function record(name, versions) {
	// A recorded package is never fetched again: its floating ranges were
	// resolved on the day it was recorded, and every case holding it depends on
	// that. Delete its file to record it afresh.
	if (existsSync(join(fixtureDir, fileNameFor(name)))) return;

	const response = await fetch(`${REGISTRY}${encodeName(name)}`, { headers: { accept: ACCEPT } });
	if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);

	const trimmed = trim(await response.json(), name, versions);
	await writeFile(
		join(fixtureDir, fileNameFor(name)),
		`${JSON.stringify(trimmed, null, "\t")}\n`,
	);
	console.log(`${name}: ${versions.join(", ")}`);
}

/** The listed versions, and the tags that still point at one of them. */
function trim(packument, name, versions) {
	const kept = keep(packument, name, versions);
	return {
		name: packument.name ?? name,
		"dist-tags": tagsFor(packument, kept, versions),
		versions: kept,
	};
}

function keep(packument, name, versions) {
	const kept = {};
	for (const version of versions) {
		const entry = packument.versions?.[version];
		if (entry === undefined) throw new Error(`${name}: no version ${version} published`);
		kept[version] = entry;
	}
	return kept;
}

/**
 * `latest` is pinned to the last version listed rather than to whatever npmjs
 * calls latest today: version selection reads it for a spec that names no
 * version, so taking the registry's answer would put the date of the recording
 * into the fixture.
 */
function tagsFor(packument, kept, versions) {
	const tags = Object.fromEntries(
		Object.entries(packument["dist-tags"] ?? {}).filter(([, version]) => version in kept),
	);
	tags.latest = versions[versions.length - 1];
	return tags;
}
