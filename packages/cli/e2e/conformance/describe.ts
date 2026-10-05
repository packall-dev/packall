import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";

import { extract, list } from "tar";

import { ArtifactKind, MANIFEST_FILE, README_FILE } from "@packall/core";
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

const normalizeManifest = (text: string): unknown => {
	const manifest = JSON.parse(text);
	return {
		...manifest,
		createdAt: NOW,
		tool: { ...manifest.tool, version: TOOL },
	};
};

/** `Created 2026-09-22T10:00:00.000Z by packall 0.5.4.` — the guide's one moving line. */
const normalizeGuide = (text: string): string =>
	text.replace(/^Created .* by packall .*$/mu, `Created ${NOW} by packall ${TOOL}.`);

const describeBytes = (path: string, bytes: Uint8Array): FileDescription => {
	const text = () => new TextDecoder().decode(bytes);
	if (path.endsWith(MANIFEST_FILE))
		return { kind: "manifest", manifest: normalizeManifest(text()) };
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
const describeArchive = async (path: string): Promise<ReadonlyArray<EntryDescription>> => {
	// Two passes, and not for want of trying one. Reading an entry's body from
	// the stream `list` hands out lost content intermittently — a real tarball
	// recorded as zero bytes and the hash of nothing, roughly one run in ten,
	// with and without `noResume`. Names come from the listing, which is exact
	// and is what the entry names are read from; bytes come from an extraction,
	// which is a file on disk either way.
	const listed: Array<{ readonly path: string; readonly directory: boolean }> = [];
	const aliased: Array<string> = [];
	await list({
		file: path,
		onReadEntry: (entry) => {
			listed.push({ path: entry.path, directory: entry.type === "Directory" });
			// A bundle holds one file per package and nothing that stands in for
			// another file. A hardlink entry would hand two packages the same bytes
			// on extraction, which is worth failing loudly rather than recording.
			if (entry.type === "Link" || entry.type === "SymbolicLink") {
				aliased.push(`${entry.type} ${entry.path} -> ${entry.linkpath ?? "?"}`);
			}
		},
	});

	if (aliased.length > 0) {
		throw new Error(`${path} aliases entries: ${aliased.join(" | ")}`);
	}

	const dir = await mkdtemp(join(tmpdir(), "packall-archive-"));
	try {
		await extract({ file: path, cwd: dir });

		const entries = await Promise.all(
			listed.map(async (entry): Promise<EntryDescription> => {
				// A directory carries no content, and its path is the whole of what
				// it promises.
				if (entry.directory) return { path: entry.path, kind: "directory" };

				const bytes = await readFile(join(dir, entry.path));
				return Object.assign({ path: entry.path }, describeBytes(entry.path, bytes));
			}),
		);

		return entries.toSorted((left, right) => left.path.localeCompare(right.path));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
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
				? { kind: "archive", entries: await describeArchive(path) }
				: describeBytes(path, bytes);
			return [key, description] as const;
		}),
	);
	const tree: Record<string, FileDescription> = Object.fromEntries(described);

	return {
		requests: countRequests(output.requests),
		stdout: output.stdout === "" ? null : describeJson(output.stdout, output.outDir, files),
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
const describeJson = (text: string, outDir: string, files: Files): unknown => {
	const json = JSON.parse(text);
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
