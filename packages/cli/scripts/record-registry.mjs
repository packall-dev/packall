// Records the packuments the conformance suite replays, and is the only thing
// in this repository that talks to npmjs. Run it to add a package to the replay
// set, never to absorb a change in what the tool produces: CONTRIBUTING says
// what to do instead, and why re-fetching moves closures on its own.
//
// Each packument is trimmed to the versions the suite's `packages.json` lists,
// and a version already recorded is kept as it is. A floating range in one of
// them — `csstype: "^3.0.2"` — resolves against the registry as it was on the
// day of recording, so recording a deleted fixture afresh can pull in a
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
	const file = join(fixtureDir, fileNameFor(name));
	const recorded = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : undefined;

	// A recorded version is never fetched again: every case holding it depends
	// on what the registry said the day it was recorded.
	const missing = versions.filter((version) => recorded?.versions[version] === undefined);
	if (missing.length === 0) return;

	const response = await fetch(`${REGISTRY}${encodeName(name)}`, { headers: { accept: ACCEPT } });
	if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);

	const trimmed = trim(await response.json(), name, versions, recorded);
	await writeFile(file, `${JSON.stringify(trimmed, null, "\t")}\n`);
	console.log(`${name}: ${missing.join(", ")}`);
}

/** The listed versions, and the tags that still point at one of them. */
function trim(packument, name, versions, recorded) {
	const kept = keep(packument, name, versions, recorded);
	return {
		name: recorded?.name ?? packument.name ?? name,
		// A tag the fixture already holds keeps the version it was recorded with.
		"dist-tags": tagsFor(
			{ ...packument["dist-tags"], ...recorded?.["dist-tags"] },
			kept,
			versions,
		),
		versions: kept,
	};
}

function keep(packument, name, versions, recorded) {
	const kept = {};
	for (const version of versions) {
		const entry = recorded?.versions[version] ?? packument.versions?.[version];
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
function tagsFor(distTags, kept, versions) {
	const tags = Object.fromEntries(
		Object.entries(distTags).filter(([, version]) => version in kept),
	);
	tags.latest = versions[versions.length - 1];
	return tags;
}
