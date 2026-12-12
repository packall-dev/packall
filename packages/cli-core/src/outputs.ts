import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type {
	BundleArtifact,
	BundleContext,
	BundleResult,
	Resolution,
	ValueOf,
} from "@packall/core";
import {
	ArtifactKind,
	bundlePath,
	Layout,
	MANIFEST_FILE,
	nestsByEcosystem,
	plannedOutputs,
} from "@packall/core";

/** What a run did to one artifact it wrote. */
export const ArtifactStatus = {
	/** Nothing was there before. */
	Created: "created",
	/** The run wrote over what was there. */
	Replaced: "replaced",
} as const;

export type ArtifactStatus = ValueOf<typeof ArtifactStatus>;

/** What a run did, as a whole. */
export const Outcome = {
	/** It wrote at least one artifact, new or over an old one. */
	Written: "written",
	/** A successful run that wrote no artifacts, excluding dry runs. */
	Unchanged: "unchanged",
	/** A dry run: it resolved and wrote nothing. */
	Planned: "planned",
} as const;

export type Outcome = ValueOf<typeof Outcome>;

/** Why a requirement a file listed was left out. */
export const SkipReason = {
	/** Its condition holds in none of the environments the run resolves for. */
	NoEnvironment: "no-environment",
} as const;

export type SkipReason = ValueOf<typeof SkipReason>;

/** A requirement a file listed that the run left out. */
export type SkippedSpec = {
	readonly ecosystem: string;
	/** The requirement as the file wrote it. */
	readonly raw: string;
	readonly reason: SkipReason;
};

/** What a finished run did to its output directory, beside what it wrote. */
export type RunOutputs = {
	/** Paths of the artifacts that replaced what was there. */
	readonly replaced: ReadonlySet<string>;
	/** Paths of the outputs that were already there and were kept, never written. */
	readonly kept: ReadonlyArray<string>;
	readonly skippedSpecs: ReadonlyArray<SkippedSpec>;
};

/** A run that replaced nothing, kept nothing and skipped nothing. */
export const noOutputs: RunOutputs = { replaced: new Set(), kept: [], skippedSpecs: [] };

/**
 * Where, under `options.outDir`, the files the run writes sit: the outputs the
 * overwrite policy guards and, in `flat`, every package file, since those are
 * artifacts too. Separated by `/`.
 */
const candidates = (resolution: Resolution, options: BundleContext): ReadonlyArray<string> => {
	if (
		(options.layout === Layout.Dir || options.layout === Layout.Flat) &&
		options.skipExisting?.has(MANIFEST_FILE) === true
	) {
		return [];
	}
	const planned = plannedOutputs(resolution, options).map((output) => output.file);
	if (options.layout !== Layout.Flat) return planned;
	const nested = nestsByEcosystem(resolution.packages);
	return [
		...planned,
		...resolution.packages.flatMap((pkg) =>
			pkg.manifest.dists.map((dist) =>
				bundlePath(Layout.Flat, pkg, dist, options.ecosystems, nested),
			),
		),
	];
};

/**
 * Which of the files a run is about to write are already in its output
 * directory, as paths under it separated by `/`. Asked just before the bundle
 * is written, once every prompt has had its say.
 */
export const existingOutputs = (
	resolution: Resolution,
	options: BundleContext,
	path: Path.Path,
): Effect.Effect<ReadonlySet<string>, never, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const found = yield* Effect.forEach(
			candidates(resolution, options),
			(file) =>
				fs.exists(path.join(options.outDir, file)).pipe(
					Effect.orElseSucceed(() => false),
					Effect.map((exists) => (exists ? [file] : [])),
				),
			{ concurrency: 16 },
		);
		return new Set(found.flat());
	});

/**
 * Whether `artifact` replaced something. A `dir` bundle is one artifact, the
 * directory, and replaced one where a bundle's manifest was already there.
 */
const replacedOne = (
	artifact: BundleArtifact,
	outDir: string,
	existing: ReadonlySet<string>,
	path: Path.Path,
): boolean =>
	existing.has(
		artifact.kind === ArtifactKind.Directory
			? MANIFEST_FILE
			: path.relative(outDir, artifact.path).split(path.sep).join("/"),
	);

/** The paths of the artifacts in `result` that replaced one of `existing`. */
export const replacedArtifacts = (
	result: BundleResult,
	outDir: string,
	existing: ReadonlySet<string>,
	path: Path.Path,
): ReadonlySet<string> =>
	new Set(
		result.artifacts.flatMap((artifact) =>
			replacedOne(artifact, outDir, existing, path) ? artifact.path : [],
		),
	);

/** What `result` amounts to. */
export const outcomeOf = (result: BundleResult): Outcome =>
	result.dryRun
		? Outcome.Planned
		: result.artifacts.length > 0
			? Outcome.Written
			: Outcome.Unchanged;
