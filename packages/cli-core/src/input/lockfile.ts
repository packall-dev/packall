import type { Command } from "effect/cli";
import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type { Ecosystem, Ecosystems, LockedTree, PackageSpec } from "@packall/core";
import { InputFileKind, readInputFile } from "@packall/core";
import type { Config } from "../config.js";
import { anyOf } from "../help.js";
import { relativeToCwd } from "../summary.js";
import { Tty } from "../tty.js";
import { InputError } from "./input-error.js";

export type LockfilePolicy =
	| { readonly _tag: "Off" }
	| { readonly _tag: "Detect" }
	| { readonly _tag: "Manager"; readonly format: string }
	| { readonly _tag: "Path"; readonly path: string };

export type LockfileCandidate = {
	readonly path: string;
	/**
	 * The tool that writes a file of this name. Absent for a path given to
	 * `--lockfile`, where only the file's content says what wrote it.
	 */
	readonly format?: string | undefined;
	/**
	 * Where the package.json sits relative to the lockfile, POSIX-style.
	 *
	 * `"."` when they are siblings. Anything else means the lockfile was found by
	 * walking up and covers more than the project that went looking for it.
	 */
	readonly importer: string;
};

export type PinnedLockfile = {
	readonly lockfile: LockedTree;
	readonly path: string;
	readonly specs: ReadonlyArray<PackageSpec>;
	/** What the lockfile said that only its ecosystem reads. */
	readonly settings?: unknown;
};

/**
 * How far up to look for a lockfile.
 *
 * Generous, because a deeply nested workspace member is normal and the search
 * stops at the first hit anyway; the bound only exists so a package.json
 * outside any repository cannot walk to the filesystem root one `..` at a time.
 */
const MAX_WALK_UP = 12;

/**
 * Reads `--lockfile`.
 *
 * Overloaded the same way `--force` is, and for the same reason: the values are
 * a small closed set of policies plus one open-ended case, and splitting them
 * across two flags would make the common form longer without making anything
 * clearer. Anything unrecognised is a path, so a lockfile called
 * `ci/locked.json` needs no extra ceremony.
 *
 * The managers are the ones `ecosystem` declares lockfiles for.
 */
export const parseLockfilePolicy = (value: string, ecosystem: Ecosystem): LockfilePolicy => {
	const normalized = value.trim().toLowerCase();

	if (normalized === "off" || normalized === "false" || normalized === "none") {
		return { _tag: "Off" };
	}
	if (normalized === "detect" || normalized === "auto" || normalized === "true") {
		return { _tag: "Detect" };
	}

	if (ecosystem.lockfiles.some((lockfile) => lockfile.format === normalized)) {
		return { _tag: "Manager", format: normalized };
	}

	return { _tag: "Path", path: value };
};

/**
 * Where the package.json sits relative to the lockfile's directory.
 *
 * Separators are normalised because the lockfile formats all spell their
 * workspace keys POSIX-style regardless of the platform that wrote them.
 */
export const importerPath = (
	lockfileDir: string,
	packageJsonDir: string,
	path: Path.Path,
): string => {
	const rel = path.relative(lockfileDir, packageJsonDir).split(path.sep).join("/");
	return rel === "" ? "." : rel;
};

/**
 * The paths a policy would consider for a package.json, nearest first.
 *
 * The walk up the directory tree is what makes this useful in a monorepo, where
 * `packages/core/package.json` has no lockfile of its own and the one that pins
 * it sits at the repository root. Each level records how to get back down, so
 * the parse can scope to that member rather than bundling every sibling's
 * dependencies too.
 *
 * The names searched at each level are `ecosystem`'s lockfiles, in its order.
 *
 * Pure, and exported so the ordering is testable without a filesystem.
 */
export const lockfileCandidates = (
	policy: LockfilePolicy,
	directory: string,
	path: Path.Path,
	ecosystem: Ecosystem,
): ReadonlyArray<LockfileCandidate> => {
	if (policy._tag === "Off") return [];
	if (policy._tag === "Path") {
		return [
			{
				path: policy.path,
				importer: importerPath(path.dirname(policy.path), directory, path),
			},
		];
	}

	const out: Array<LockfileCandidate> = [];
	let level = directory;

	for (let depth = 0; depth < MAX_WALK_UP; depth++) {
		for (const { name, format } of ecosystem.lockfiles) {
			if (policy._tag === "Manager" && policy.format !== format) continue;
			out.push({
				path: path.join(level, name),
				format,
				importer: importerPath(level, directory, path),
			});
		}

		const parent = path.dirname(level);
		if (parent === level) break;
		level = parent;
	}

	return out;
};

/**
 * Settles which lockfile — if any — pins this run.
 *
 * Returns `null` for "resolve the ranges fresh", which is what `--lockfile off`
 * asks for and what happens when a project simply has no lockfile. With
 * `lockOnly`, for a manifest whose ranges are not read, either fails instead.
 * `warn` receives each warning the lockfile raises. Under `--json` the notes
 * about the search are not printed.
 */
export const pinFromLockfile = (
	config: Config,
	packageJsonPath: string,
	interactive: boolean,
	ecosystems: Ecosystems,
	lockOnly: boolean,
	warn: (warning: string) => void,
): Effect.Effect<
	PinnedLockfile | null,
	Error,
	FileSystem.FileSystem | Command.Environment | Path.Path | Tty
> =>
	Effect.gen(function* () {
		const tty = yield* Tty;
		const path = yield* Path.Path;
		// `--file` belongs to the default ecosystem, and so does its lockfile.
		const ecosystem = ecosystems.default;
		const policy = parseLockfilePolicy(config.lockfile, ecosystem);
		// Under `--json` the document is all a run writes.
		const note = (text: string) => {
			if (!config.json) tty.write(text);
		};
		const unpinned = (why: string, searched = true) =>
			lockOnly
				? Effect.fail(lockOnlyError(packageJsonPath, why, searched, tty, ecosystem))
				: Effect.succeed(null);
		if (policy._tag === "Off") return yield* unpinned("--lockfile off was given", false);

		const present = yield* presentCandidates(
			lockfileCandidates(policy, path.dirname(packageJsonPath), path, ecosystem),
			path,
		);

		if (present.length === 0) {
			const failure = notFoundError(policy, packageJsonPath, tty, ecosystem, lockOnly);
			if (failure !== null) return yield* Effect.fail(failure);
			if (lockOnly) return yield* unpinned("none sits beside it or above it");

			// Detect, and there is simply nothing to detect. Said out loud, because
			// "which versions did this bundle actually get" is the question this
			// whole flag exists to answer.
			note(
				`  note: no lockfile beside ${relativeToCwd(packageJsonPath, tty)} or above it — ` +
					"resolving version ranges fresh.\n" +
					"        Pass --lockfile <path> to pin, or --lockfile off to silence this.\n",
			);
			return null;
		}

		const chosen = yield* chooseLockfile(
			present,
			config,
			packageJsonPath,
			interactive,
			tty,
			lockOnly,
		);
		if (chosen === null) return yield* unpinned("none was chosen");

		const parsed = yield* readInputFile(chosen.path, ecosystems, {
			// Only scope when the file was found by walking up. A sibling lockfile
			// belongs to this project whole, and pinning it to importer "." would
			// reject the single-project files that have no workspace entries at all.
			importer: chosen.importer === "." ? undefined : chosen.importer,
		}).pipe(
			// A lockfile further up the tree that turns out not to cover this
			// package is not an error under detection — it belongs to a different
			// project, and resolving ranges is the honest fallback. Asked for
			// explicitly, or with no ranges to fall back to, it stays an error,
			// which says what is wrong with the file.
			Effect.catch((error) =>
				policy._tag === "Detect" && chosen.importer !== "." && !lockOnly
					? Effect.succeed(null)
					: Effect.fail(error),
			),
		);

		if (parsed === null) {
			note(
				`  note: ${relativeToCwd(chosen.path, tty)} does not cover ` +
					`${relativeToCwd(packageJsonPath, tty)} — resolving version ranges fresh.\n`,
			);
			return null;
		}

		if (parsed.kind !== InputFileKind.Lockfile || parsed.lockfile === undefined) {
			const names = anyOf(lockfileNames(ecosystem));
			return yield* Effect.fail(
				new InputError(
					`${relativeToCwd(chosen.path, tty)} is not a lockfile — it reads as a ${parsed.kind}.\n` +
						(lockOnly
							? `  Point --lockfile at a ${names}.`
							: `  Pass --lockfile off, or point --lockfile at a ${names}.`),
				),
			);
		}

		for (const warning of parsed.lockfile.warnings) warn(warning);

		return {
			lockfile: parsed.lockfile,
			path: chosen.path,
			specs: parsed.specs,
			settings: parsed.settings,
		};
	});

/**
 * The candidates that actually exist, at the nearest level that has any.
 *
 * Nearest wins: a package with its own lockfile is not asking about the one at
 * the repository root. Only files at that same level compete with each other,
 * which is the case worth being unsure about.
 */
const presentCandidates = (
	candidates: ReadonlyArray<LockfileCandidate>,
	path: Path.Path,
): Effect.Effect<ReadonlyArray<LockfileCandidate>, never, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const present: Array<LockfileCandidate> = [];
		let level: string | undefined;

		for (const candidate of candidates) {
			const candidateLevel = path.dirname(candidate.path);
			if (level !== undefined && candidateLevel !== level) break;
			const found = yield* fs.exists(candidate.path).pipe(Effect.orElseSucceed(() => false));
			if (found) {
				level = candidateLevel;
				present.push(candidate);
			}
		}

		return present;
	});

/**
 * Why the search turning up nothing is fatal — or `null` when it is not.
 *
 * A policy that named something specific is an error; detection falls through
 * to resolving ranges fresh, which is a legitimate outcome.
 */
const notFoundError = (
	policy: LockfilePolicy,
	packageJsonPath: string,
	tty: Tty.Service,
	ecosystem: Ecosystem,
	lockOnly: boolean,
): InputError | null => {
	if (policy._tag === "Manager") {
		const names = ecosystem.lockfiles.flatMap((lockfile) =>
			lockfile.format === policy.format ? lockfile.name : [],
		);
		return new InputError(
			`--lockfile ${policy.format} was given, but no ${policy.format} lockfile sits beside ` +
				`${relativeToCwd(packageJsonPath, tty)} or above it.\n` +
				`  Looked for: ${names.join(", ")}\n` +
				(lockOnly
					? "  Run the install to create one."
					: "  Run the install to create one, or pass --lockfile off to resolve ranges fresh."),
		);
	}
	if (policy._tag === "Path") {
		return new InputError(`Lockfile not found: ${relativeToCwd(policy.path, tty)}`);
	}
	return null;
};

const lockfileNames = (ecosystem: Ecosystem): ReadonlyArray<string> =>
	ecosystem.lockfiles.map((lockfile) => lockfile.name);

/**
 * Why a manifest read only through a lockfile has nothing to bundle. `searched`
 * says whether the lockfiles were looked for.
 */
const lockOnlyError = (
	manifestPath: string,
	why: string,
	searched: boolean,
	tty: Tty.Service,
	ecosystem: Ecosystem,
): InputError =>
	new InputError(
		`${relativeToCwd(manifestPath, tty)} is read only through a lockfile, and ${why}.\n` +
			`  ${searched ? "Looked for" : "Lockfiles it reads"}: ${lockfileNames(ecosystem).join(", ")}\n` +
			"  Lock the project, or pass its lockfile with --file or --lockfile <path>.",
	);

/** Whose versions a candidate holds, to finish "the exact versions …". */
const pinnedBy = (candidate: LockfileCandidate): string =>
	candidate.format === undefined ? "it pins" : `${candidate.format} installed`;

/**
 * Asks which lockfile to pin to, when there is anything worth asking.
 *
 * Under `--interactive` this always asks, even with a single candidate, so the
 * echoed command comes out saying exactly which file was used rather than
 * `detect` — the point of the echo is that it reproduces the run somewhere with
 * a different directory next to it.
 *
 * Outside `--interactive`, one candidate is used and several are refused:
 * picking one for you is precisely the kind of guess this feature exists to
 * eliminate.
 */
const chooseLockfile = (
	candidates: ReadonlyArray<LockfileCandidate>,
	config: Config,
	packageJsonPath: string,
	interactive: boolean,
	tty: Tty.Service,
	lockOnly: boolean,
): Effect.Effect<LockfileCandidate | null, Error, Command.Environment> =>
	Effect.gen(function* () {
		const first = candidates[0];
		if (first === undefined) return null;

		const ask = config.interactive && interactive && !config.yes && !config.json;

		if (!ask) {
			if (candidates.length === 1) return first;
			return yield* Effect.fail(
				new InputError(
					`${candidates.length} lockfiles sit beside ${relativeToCwd(packageJsonPath, tty)}:\n` +
						candidates
							.map((candidate) => `    ${relativeToCwd(candidate.path, tty)}`)
							.join("\n") +
						"\n  Choosing between them is a guess. Name one with --lockfile " +
						`${candidates.flatMap((candidate) => candidate.format ?? []).join("|")}${lockOnly ? "." : ", or pass --lockfile off."}`,
				),
			);
		}

		const manifest = tty.path.basename(packageJsonPath);
		const fresh = {
			title: "Resolve the version ranges fresh",
			value: null,
			description:
				"Takes the newest version matching each range, as if there were no lockfile.",
		};
		return yield* Prompt.run(
			Prompt.Select<LockfileCandidate | null>({
				message:
					candidates.length === 1
						? `${relativeToCwd(first.path, tty)} sits beside this ${manifest}. Bundle the versions it pins?`
						: `${candidates.length} lockfiles sit beside this ${manifest}. Which pins this bundle?`,
				choices: [
					...candidates.map((candidate) => ({
						title: `${relativeToCwd(candidate.path, tty)} — the exact versions ${pinnedBy(candidate)}`,
						value: candidate,
						description: "Reproduces the install this lockfile records.",
					})),
					// A manifest read only through its lockfile has no ranges to resolve.
					...(lockOnly ? [] : [fresh]),
				],
			}),
		).pipe(
			// Ctrl-C at the question, or no real TTY after all. Pinning is the
			// default this flag ships with, so it is also the safe fall-through.
			Effect.orElseSucceed(() => first),
		);
	});
