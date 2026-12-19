import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";

import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as Stream from "effect/Stream";

import type { BundleManifest, ManifestEntry, ManifestFile } from "@packall/core";
import { ArtifactKind, MANIFEST_FILE, README_FILE } from "@packall/core";
import { jsonRequested } from "@packall/host/cli";
import type { RunOutput } from "./harness.js";

/** One file in the output, described by what it is rather than by its bytes. */
type FileDescription =
	| { readonly kind: "manifest"; readonly manifest: unknown }
	| { readonly kind: "guide"; readonly text: string }
	| { readonly kind: "archive"; readonly entries: ReadonlyArray<EntryDescription> }
	| { readonly kind: "directory" }
	| { readonly kind: "file"; readonly bytes: number; readonly sha256: string };

type EntryDescription = { readonly path: string } & FileDescription;

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/**
 * Whether a file's *length* is the release's to decide rather than the input's.
 *
 * Two kinds qualify. A gzipped archive, because the manifest inside it carries a
 * timestamp, so the same tree compresses to a slightly different size each run.
 * And the manifest and the guide themselves, because both name the tool version:
 * `0.5.5` and `0.6.0-beta.1` are different lengths, so their sizes would move on
 * a release that changed nothing a user asked for. Their contents are compared in
 * full elsewhere, with the version replaced.
 */
const decidedByRelease = (path: string, gzip: boolean): boolean =>
	gzip || basename(path) === MANIFEST_FILE || basename(path) === README_FILE;

/** Every file the run wrote, by absolute path. */
type Files = ReadonlyMap<string, { readonly bytes: number; readonly gzip: boolean }>;

/** `1f 8b`, which every `.tar.gz` starts with and no fixture's stand-in bytes do. */
const isGzip = (bytes: Uint8Array): boolean => bytes[0] === 0x1f && bytes[1] === 0x8b;

/**
 * The two values in every bundle that are a property of the run rather than of
 * what was asked for.
 *
 * `createdAt` moves every second and the tool version moves every release, so
 * a snapshot holding either would report a change on a day nothing changed.
 */
const NOW = "<createdAt>";
const TOOL = "<version>";

/** Stands in for a byte count gzip decides. See {@link normalizeJson}. */
const BYTES = "<bytes>";

/** Fails the case, naming what in the new output did not hold. */
const check: (holds: boolean, message: string) => asserts holds = (holds, message) => {
	if (!holds) throw new Error(`conformance: ${message}`);
};

/** Whether `actual` holds exactly the keys of `expected`, in its order. */
const sameKeys = (actual: object, expected: ReadonlyArray<string>): boolean =>
	JSON.stringify(Object.keys(actual)) === JSON.stringify(expected);

/** The name npm gives a version's tarball: the package's name without its scope, and the version. */
const npmFilename = (name: string, version: string): string =>
	`${name.slice(name.lastIndexOf("/") + 1)}-${version}.tgz`;

/**
 * Where a bundle of one ecosystem in `layout` keeps npm's tarball: the
 * registry's own path, or in `flat` the name with its scope's `/` as `-`.
 */
const npmPath = (name: string, version: string, layout: string): string =>
	layout === "flat"
		? `${name.replace("/", "-")}@${version}.tgz`
		: `${name}/-/${npmFilename(name, version)}`;

/**
 * One npm file as manifest v2 and `--json` write it, checked in full: its keys,
 * in order, and the name and path the package's identity and the layout give
 * it. Every replayed file carries an `integrity` and no `shasum`, and only a
 * downloaded one has `bytes`. The URL and checksum are left to the frozen
 * comparison they are mapped onto.
 */
const splitFile = (
	file: ManifestFile,
	pkg: { readonly name: string; readonly version: string },
	layout: string,
	downloaded: boolean,
) => {
	const { filename, path, url, bytes, ...digests } = file;
	const named = `${pkg.name}@${pkg.version}`;
	check(
		sameKeys(file, ["filename", "path", "url", "integrity", ...(downloaded ? ["bytes"] : [])]),
		`${named}'s file keys ${Object.keys(file).join(", ")}`,
	);
	check(filename === npmFilename(pkg.name, pkg.version), `${named}'s file is named ${filename}`);
	check(path === npmPath(pkg.name, pkg.version, layout), `${named}'s file is at ${path}`);
	return { path, url, bytes, digests };
};

/** The keys a v2 manifest holds, in order. */
const MANIFEST_KEYS = [
	"manifestVersion",
	"tool",
	"createdAt",
	"registries",
	"requested",
	"roots",
	"options",
	"packages",
	"warnings",
	"totals",
];

/**
 * Manifest v2, written back as the v1 these snapshots recorded, after checking
 * what v2 added.
 *
 * Version 2 changed the shape and kept every npm fact, so the facts are
 * compared as strictly as before: each file's path, URL, checksum and size,
 * each package's reasons, the registry, the options and the totals. What v2
 * added is checked here, by name, and is the only thing dropped: the version
 * number, each package's `ecosystem`, its files grouped under it with their
 * `filename`, a `registry` on a package another registry answered for, and
 * `options.platformThreshold`. An npm package has one file, so it maps onto
 * the one v1 entry.
 */
const asVersion1 = (manifest: BundleManifest) => {
	check(manifest.manifestVersion === 2, `manifest version ${manifest.manifestVersion}`);
	check(sameKeys(manifest, MANIFEST_KEYS), `manifest keys ${Object.keys(manifest).join(", ")}`);
	const { npm: registry, ...others } = manifest.registries;
	check(
		registry !== undefined && Object.keys(others).length === 0,
		"registries other than npm's",
	);
	check(sameKeys(registry, ["url"]), "npm's registry entry is not { url }");

	const npm = registry.url;
	const { platformThreshold, ...options } = manifest.options;
	check(
		JSON.stringify(platformThreshold) === JSON.stringify({ mb: 250, source: "default" }),
		`platformThreshold ${JSON.stringify(platformThreshold)}`,
	);

	const packages = manifest.packages.map((entry: ManifestEntry) => {
		const answered = "registry" in entry;
		check(
			sameKeys(entry, [
				"ecosystem",
				"name",
				"version",
				...(answered ? ["registry"] : []),
				"reasons",
				"files",
			]),
			`package keys ${Object.keys(entry).join(", ")}`,
		);
		check(entry.ecosystem === "npm", `${entry.name} is in ${entry.ecosystem}`);
		check(!answered || entry.registry !== npm, `${entry.name} names npm's registry again`);
		const [file] = entry.files;
		check(
			file !== undefined && entry.files.length === 1,
			`${entry.name} has ${entry.files.length} files`,
		);

		const { path, url, bytes, digests } = splitFile(file, entry, options.layout, true);
		return {
			name: entry.name,
			version: entry.version,
			path,
			tarball: url,
			...digests,
			bytes,
			reasons: entry.reasons,
		};
	});

	return {
		manifestVersion: 1,
		tool: manifest.tool,
		createdAt: manifest.createdAt,
		registry: { kind: "npm", url: npm },
		requested: manifest.requested,
		roots: manifest.roots,
		options,
		packages,
		warnings: manifest.warnings,
		totals: manifest.totals,
	};
};

const normalizeManifest = (manifest: BundleManifest): unknown => {
	const recorded = asVersion1(manifest);
	return {
		...recorded,
		createdAt: NOW,
		tool: { ...recorded.tool, version: TOOL },
	};
};

/**
 * The line that publishes a bundle's tarballs, as the guide writes it now and as the recordings
 * hold it, for the tree layouts and for `flat`. `import.test.ts` runs the new ones.
 */
const publishLines = [
	{
		written: `    find ./bundle -name '*.tgz' -exec sh -c 's=0; for f do npm publish --tag bundled --no-provenance --registry <url> "$f" || s=1; done; exit $s' sh {} +`,
		recorded: "    find ./bundle -name '*.tgz' -exec npm publish --registry <url> {} \\;",
	},
	{
		written: `    (s=0; for f in ./*.tgz; do npm publish --tag bundled --no-provenance --registry <url> "$f" || s=1; done; exit $s)`,
		recorded: '    for f in *.tgz; do npm publish --registry <url> "$f"; done',
	},
];

/**
 * Puts the recorded publish line back in place of the one written now, which has to be there
 * exactly once and whole. Any other change to the guide still differs from its recording.
 */
const asRecordedGuide = (text: string): string => {
	const lines = text.split("\n");
	const published = lines.filter((line) => line.includes("npm publish "));
	const known = publishLines.find(({ written }) => written === published[0]);
	if (known === undefined || published.length !== 1) {
		throw new Error(`Unexpected publish command in the import guide: ${published.join("\n")}`);
	}
	return lines.map((line) => (line === known.written ? known.recorded : line)).join("\n");
};

/** `Created 2026-09-22T10:00:00.000Z by packall 0.5.4.` — the guide's one moving line. */
const normalizeGuide = (text: string): string =>
	asRecordedGuide(text).replace(
		/^Created .* by packall .*$/mu,
		`Created ${NOW} by packall ${TOOL}.`,
	);

/** Every manifest the run wrote, loose or inside an archive, as it wrote it. */
type Manifests = Array<BundleManifest>;

const describeBytes = (path: string, bytes: Uint8Array, manifests: Manifests): FileDescription => {
	const text = () => new TextDecoder().decode(bytes);
	if (path.endsWith(MANIFEST_FILE)) {
		const manifest: BundleManifest = JSON.parse(text());
		manifests.push(manifest);
		return { kind: "manifest", manifest: normalizeManifest(manifest) };
	}
	if (path.endsWith(README_FILE)) return { kind: "guide", text: normalizeGuide(text()) };
	return { kind: "file", bytes: bytes.byteLength, sha256: sha256(bytes) };
};

/**
 * What is inside an archive, entry by entry.
 *
 * The archive's own bytes are never recorded: gzip is free to encode the same
 * input differently, so the file's hash would be a test of the compressor.
 * What the bundle promises is the tree inside, which this reads back.
 */
const describeArchive = async (
	path: string,
	manifests: Manifests,
): Promise<ReadonlyArray<EntryDescription>> => {
	const read = await Effect.runPromise(
		Stream.make(new Uint8Array(gunzipSync(await readFile(path)))).pipe(
			Stream.pipeThroughChannel(Tar.decode()),
			// Each body is read before the next entry is pulled, as the decoder requires.
			Stream.mapEffect(({ header, body }) =>
				Effect.map(Stream.runCollect(body), (chunks) => ({
					header,
					bytes: Buffer.concat(chunks),
				})),
			),
			Stream.runCollect,
		),
	);

	// A bundle holds one file per package and nothing that stands in for
	// another file. A link entry would hand two packages the same bytes on
	// extraction, which is worth failing loudly rather than recording.
	const aliased = read.flatMap(({ header }) =>
		header.type === "Hardlink" || header.type === "Symlink"
			? [`${header.type} ${header.path} -> ${header.linkTarget ?? "?"}`]
			: [],
	);
	if (aliased.length > 0) {
		throw new Error(`${path} aliases entries: ${aliased.join(" | ")}`);
	}

	const entries = read.map(({ header, bytes }): EntryDescription =>
		// A directory carries no content, and its path is the whole of what it
		// promises.
		header.type === "Directory"
			? { path: header.path, kind: "directory" }
			: Object.assign({ path: header.path }, describeBytes(header.path, bytes, manifests)),
	);

	return entries.toSorted((left, right) => left.path.localeCompare(right.path));
};

/** A dry run writes nothing, so there may be no directory at all. */
const walk = async (dir: string): Promise<ReadonlyArray<string>> => {
	if (!existsSync(dir)) return [];

	const found: Array<string> = [];
	for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
		if (entry.isFile()) found.push(join(entry.parentPath, entry.name));
	}
	return found.toSorted();
};

/** The summary's count of what a run wrote: `  2 artifacts in ./out`. */
const RECEIPT = /^ {2}(\d+) artifacts? in /;

/**
 * A text run's stdout, checked and then dropped, as these snapshots recorded
 * none: one path for each artifact the run wrote, in the order and the form
 * the summary on stderr lists them, each a file the run wrote or `--out`
 * itself for `dir`, and as many as the summary counts. A run whose summary
 * counts none, such as a dry run, prints nothing. The summary is frozen with
 * the rest of stderr, so a run that stops printing its paths fails here.
 */
const withoutArtifactPaths = (output: RunOutput, files: Files): null => {
	const summary = output.stderr.split("\n");
	const receipt = summary.findIndex((line) => RECEIPT.test(line));
	const counted = receipt === -1 ? 0 : Number(RECEIPT.exec(summary[receipt] ?? "")?.[1]);
	if (counted === 0) {
		check(output.stdout === "", "stdout holds paths for a run that wrote nothing");
		return null;
	}
	const printed = output.stdout.split("\n");
	check(printed.pop() === "", "stdout does not end in a newline");
	const done = summary.findIndex((line) => line.startsWith("Done in "));
	check(done !== -1 && receipt > done, "the summary counts artifacts before the run is done");
	const listed = summary
		.slice(done + 1, receipt)
		.filter((line) => line.startsWith("  ") && !line.startsWith("  … and "))
		.map((line) => line.trim().split("  ")[0]);
	check(printed.length === counted, `stdout lists ${printed.length} paths of ${counted}`);
	check(
		JSON.stringify(printed.slice(0, listed.length)) === JSON.stringify(listed),
		`stdout lists ${printed.join(", ")}, the summary ${listed.join(", ")}`,
	);
	for (const shown of printed) {
		const target = resolve(output.outDir, "..", shown);
		check(
			target === output.outDir || files.has(target),
			`stdout names ${shown}, which the run did not write`,
		);
	}
	return null;
};

/**
 * The whole of what a run produced, as one comparable value.
 *
 * Paths are relative and posix-separated so a snapshot recorded on one host
 * matches the same run on another.
 */
export const describeRun = async (
	output: RunOutput,
): Promise<{
	readonly requests: Record<string, number>;
	readonly stdout: unknown;
	readonly stderr: ReadonlyArray<string>;
	readonly tree: Record<string, FileDescription>;
}> => {
	const files = new Map<string, { readonly bytes: number; readonly gzip: boolean }>();
	const manifests: Manifests = [];
	const described = await Promise.all(
		(await walk(output.outDir)).map(async (path) => {
			const key = relative(output.outDir, path).split(sep).join("/");
			// `flat` and `per-spec` stage with hard links. An output file that kept
			// one shares its bytes with another path, and a write to either changes
			// both.
			const { nlink } = await stat(path);
			if (nlink !== 1) {
				throw new Error(`conformance: ${key} is one of ${nlink} links to the same bytes`);
			}

			const bytes = await readFile(path);
			// A `.tgz` in the output is either an archive this run packed or a
			// package file it downloaded, and `flat` and `dir` produce the second.
			// The recorded packages' bytes are the fixture's stand-in text, so the
			// gzip magic number is what tells the two apart — reading one as the
			// other described a real file as an archive holding nothing.
			const gzip = isGzip(bytes);
			files.set(path, { bytes: bytes.byteLength, gzip });

			const description: FileDescription = gzip
				? { kind: "archive", entries: await describeArchive(path, manifests) }
				: describeBytes(path, bytes, manifests);
			return [key, description] as const;
		}),
	);
	const tree: Record<string, FileDescription> = Object.fromEntries(described);

	return {
		requests: countRequests(output.requests),
		stdout: !jsonRequested(output.args)
			? withoutArtifactPaths(output, files)
			: output.stdout === ""
				? null
				: describeJson(output.stdout, output.outDir, files, manifests),
		stderr: describeText(output.stderr, output.outDir, files),
		tree,
	};
};

/** The checkout this ran in, which is a different path on every machine. */
const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");

/** A path as JSON writes it, with each separator escaped. */
const escaped = (path: string): string => JSON.stringify(path).slice(1, -1);

/**
 * Removes the two paths that belong to the machine rather than to the run.
 *
 * `--file` prints the lockfile it pinned from, and that is an absolute path: the
 * first recording of those cases carried `C:\Users\…` into the snapshot, which
 * no other machine could match. Separators are rewritten with it, so a snapshot
 * recorded on Windows is the one Linux produces. Both spellings go: a path
 * inside JSON has its separators escaped, and one printed to a terminal does
 * not.
 */
const scrub = (text: string, outDir: string): string =>
	text
		.replaceAll(escaped(outDir), "<outDir>")
		.replaceAll(outDir, "<outDir>")
		.replaceAll(escaped(REPO), "<repo>")
		.replaceAll(REPO, "<repo>")
		.replaceAll(/<(?:outDir|repo)>[^"\s]*/gu, (match) =>
			match.replaceAll("\\\\", "/").replaceAll("\\", "/"),
		);

/**
 * What was asked of the registry, and how often.
 *
 * Counted rather than listed in order: downloads run concurrently, so the
 * order is the scheduler's and only the tally is the program's. A packument
 * fetched twice is the memo failing; a file fetched twice is the walk failing
 * to deduplicate.
 */
const countRequests = (requests: ReadonlyArray<string>): Record<string, number> => {
	const counts = new Map<string, number>();
	for (const url of requests) {
		counts.set(url, (counts.get(url) ?? 0) + 1);
	}

	return Object.fromEntries([...counts].toSorted(([left], [right]) => left.localeCompare(right)));
};

/**
 * `--json` without the fields it gained beside manifest v2 and with its run
 * results, after checking them: `ecosystem` on each root and package, each
 * package's `files`, each artifact's `status`, and `outcome`, `kept`,
 * `skippedSpecs` and `experimental`.
 *
 * An npm package's one file repeats its `tarball` and `integrity`, and its
 * entry in every manifest the run wrote that holds the package. A dry run
 * downloads nothing, so its files have no `bytes`. Every case writes into an
 * empty directory, lists no conditional requirement and enables no
 * experimental feature, so each artifact was created, nothing was kept or
 * skipped, nothing is listed in `experimental`, and the outcome is `planned`
 * for a dry run and `written` otherwise. Everything else `--json` held stays
 * and is compared as recorded.
 */
const withoutAdditions = <
	Json extends {
		readonly dryRun: boolean;
		readonly layout: string;
		readonly outcome: string;
		readonly kept: ReadonlyArray<string>;
		readonly skippedSpecs: ReadonlyArray<unknown>;
		readonly experimental: ReadonlyArray<string>;
		readonly artifacts: ReadonlyArray<{
			readonly kind: ArtifactKind;
			readonly path: string;
			readonly bytes: number;
			readonly status: string;
		}>;
		readonly roots: ReadonlyArray<{ readonly ecosystem: string; readonly raw: string }>;
		readonly packages: ReadonlyArray<{
			readonly ecosystem: string;
			readonly name: string;
			readonly version: string;
			readonly integrity: string | null;
			readonly tarball: string | null;
			readonly files: ReadonlyArray<ManifestFile>;
		}>;
	},
>(
	json: Json,
	manifests: Manifests,
) => {
	const roots = json.roots.map((root) => {
		const { ecosystem, ...rest } = root;
		check(ecosystem === "npm", `root ${root.raw} is in ${ecosystem}`);
		return rest;
	});

	const packages = json.packages.map((pkg) => {
		const { ecosystem, files, ...rest } = pkg;
		const named = `${pkg.name}@${pkg.version}`;
		const [file] = files;
		check(ecosystem === "npm", `${named} is in ${ecosystem}`);
		check(
			file !== undefined && files.length === 1,
			`${named} has ${files.length} files in --json`,
		);

		const { url, digests } = splitFile(file, pkg, json.layout, !json.dryRun);
		check(url === pkg.tarball, `${named}'s file is ${url}, its tarball ${pkg.tarball}`);
		check(
			(digests["integrity"] ?? null) === pkg.integrity,
			`${named}'s file has integrity ${String(digests["integrity"])}, the package ${pkg.integrity}`,
		);

		const recorded = manifests.flatMap((manifest) =>
			manifest.packages.filter(
				(entry) =>
					entry.ecosystem === ecosystem &&
					entry.name === pkg.name &&
					entry.version === pkg.version,
			),
		);
		check(json.dryRun || recorded.length > 0, `no manifest holds ${named}`);
		for (const entry of recorded) {
			check(
				JSON.stringify(entry.files) === JSON.stringify(files),
				`${named}'s files in --json are not the manifest's`,
			);
		}
		return rest;
	});

	const artifacts = json.artifacts.map((artifact) => {
		const { status, ...rest } = artifact;
		check(status === "created", `${artifact.path} was ${status}`);
		return rest;
	});

	const { outcome, kept, skippedSpecs, experimental, ...rest } = json;
	const expected = json.dryRun ? "planned" : "written";
	check(outcome === expected, `the outcome is ${outcome}, not ${expected}`);
	check(kept.length === 0, `kept ${kept.join(", ")}`);
	check(skippedSpecs.length === 0, `skipped ${JSON.stringify(skippedSpecs)}`);
	check(experimental.length === 0, `enabled ${experimental.join(", ")}`);

	return { ...rest, roots, packages, artifacts };
};

/**
 * `--json`, checked against the files it describes and then stripped of the two
 * figures the run decides rather than the input.
 *
 * A gzipped archive's size is one of them: gzip may encode the same tree
 * differently between runs, and does — the manifest inside carries a timestamp,
 * so one case reported 3.8 KB and then 3.7 KB. Every other size stays, and the
 * ones that go are checked first against the file on disk. Replacing them
 * unchecked left the contract open: reporting a wrong file name and a negative
 * length for every artifact passed all 29 cases.
 */
const describeJson = (
	text: string,
	outDir: string,
	files: Files,
	manifests: Manifests,
): unknown => {
	const json = withoutAdditions(JSON.parse(text), manifests);
	const artifacts: ReadonlyArray<{
		readonly kind: ArtifactKind;
		readonly path: string;
		readonly bytes: number;
	}> = json.artifacts;

	let reportedBytes = 0;
	let anyRelease = false;

	const described = artifacts.map((artifact) => {
		reportedBytes += artifact.bytes;

		// `dir` reports its tree, which is a directory and not one of the files.
		// Its size is the sum of what was downloaded, so it stands still.
		if (artifact.kind === ArtifactKind.Directory) {
			return Object.assign({}, artifact, { path: "<outDir>" });
		}

		const found = files.get(artifact.path);
		if (found === undefined) {
			throw new Error(
				`conformance: --json names ${artifact.path}, which the run did not write`,
			);
		}
		if (found.bytes !== artifact.bytes) {
			throw new Error(
				`conformance: --json reports ${artifact.bytes} bytes for ${artifact.path}, which is ${found.bytes} on disk`,
			);
		}

		const release = decidedByRelease(artifact.path, found.gzip);
		anyRelease ||= release;

		// The directory is this run's temporary one; the file name is the output.
		return Object.assign({}, artifact, {
			path: `<outDir>/${basename(artifact.path)}`,
			...(release ? { bytes: BYTES } : {}),
		});
	});

	if (json.totals.artifactBytes !== reportedBytes) {
		throw new Error(
			`conformance: --json totals ${json.totals.artifactBytes} artifact bytes against ${reportedBytes} in its own list`,
		);
	}

	const normalized = {
		...json,
		elapsedMs: "<elapsedMs>",
		totals: anyRelease ? { ...json.totals, artifactBytes: BYTES } : json.totals,
		artifacts: described,
	};

	// Scrubbed on the way out rather than on the way in: the assertions above
	// need the real paths to find the files, and any *other* field carrying one —
	// `outDir`, a warning naming a lockfile — should not reach the snapshot.
	return JSON.parse(scrub(JSON.stringify(normalized), outDir));
};

/**
 * The printed summary, line by line.
 *
 * Kept as lines rather than one blob so a diff points at the line that moved.
 * A size is replaced only where the release decides it: the lines naming a
 * packed archive, the manifest or the guide, and the total that sums them. A
 * size the fixtures decide stays, so "downloaded 3 packages (132 B)" is a value
 * this suite holds still.
 */
const describeText = (text: string, outDir: string, files: Files): ReadonlyArray<string> => {
	const released = [...files].flatMap(([path, file]) =>
		decidedByRelease(path, file.gzip) ? basename(path) : [],
	);

	const lines = scrub(text, outDir)
		.replaceAll(/\d+(\.\d+)?(ms|s)\b/gu, "<time>")
		.split("\n")
		.map((line) => line.trimEnd());

	const names = (line: string): boolean => released.some((name) => line.includes(name));

	// The total sums the artifacts listed above it, so it moves only when one of
	// them does. `dir` reports its tree, whose size is the sum of what was
	// downloaded: the manifest and the guide sit inside it without being listed,
	// and that total stands still.
	const totalMoves = lines.some(names);

	return lines.map((line) =>
		names(line) || (totalMoves && isTotals(line))
			? line.replaceAll(/\d+(\.\d+)? (B|KB|MB|GB)\b/gu, BYTES)
			: line,
	);
};

/** `  3 artifacts in ./out (11.4 KB total)`, the one line that sums the rest. */
const isTotals = (line: string): boolean => /\bartifacts? in\b/u.test(line);
