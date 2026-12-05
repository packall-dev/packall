import * as Effect from "effect/Effect";

import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf, formatPackage, formatSpec } from "./ecosystem/ecosystems.js";
import { Phase } from "./enums/phase.js";
import { PlatformThresholdError } from "./errors.js";
import type { PlatformBytes, PlatformFiles } from "./platform-files.js";
import { DEFAULT_PLATFORM_THRESHOLD, MEGABYTE } from "./platform-files.js";
import { parsePlatformTarget } from "./platform.js";
import * as Progress from "./progress.js";
import type { Edge, PackageDist, Registries, Registry } from "./registry.js";
import { registryFor } from "./registry.js";
import type { PackageKey, Resolution, ResolvedPackage } from "./resolve.js";
import { keyOf } from "./resolve.js";

/** One platform-specific file of a resolution, with what is known of its size. */
type MeasuredFile = {
	readonly pkg: ResolvedPackage;
	readonly dist: PackageDist;
	readonly platforms: ReadonlyArray<string>;
	/** Its length, where the packument or the registry gave it. */
	readonly size: number | undefined;
	/** The most it can be, where only that is known. */
	readonly bound: number | undefined;
	/** The packages whose file it is, by key: one, or several versions sharing it. */
	readonly owners: ReadonlyArray<PackageKey>;
	/** Whether it stays in a bundle narrowed to other platforms, so long as an owner does. */
	readonly stays: boolean;
};

/** How one package was reached: by a spec, or by an edge of another package. */
type Arrival =
	| { readonly _tag: "Root"; readonly narrows: boolean }
	| { readonly _tag: "Edge"; readonly from: PackageKey; readonly narrows: boolean };

/** The platforms each package's files are built for, and how each was reached. */
type Graph = {
	readonly platforms: ReadonlyMap<PackageKey, ReadonlyArray<string>>;
	readonly arrivals: ReadonlyMap<PackageKey, ReadonlyArray<Arrival>>;
};

/** What the options say about the size threshold. */
type ThresholdOptions = {
	readonly ecosystems: Ecosystems;
	readonly concurrency: number;
	readonly platformThreshold?: number | undefined;
};

/** Whether two parts of a platform agree, an absent one agreeing with any. */
const agree = (a: string | undefined, b: string | undefined): boolean =>
	a === undefined || b === undefined || a === b;

/** The files of `files` with neither a size nor a bound. */
const unknownOf = (files: ReadonlyArray<MeasuredFile>): ReadonlyArray<MeasuredFile> =>
	files.filter((file) => file.size === undefined && file.bound === undefined);

/**
 * Whether a file built for `file` is kept when the bundle is narrowed to
 * `chosen`, both as `--platform` spells them. An architecture either leaves
 * out, as `linux` does, matches any. A libc only `chosen` may leave out:
 * `linux-x64` is how a glibc-only file is spelled, which `linux-x64-musl`
 * does not keep.
 */
const fitsPlatform = (file: string, chosen: string): boolean => {
	if (file === chosen) return true;
	const built = parsePlatformTarget(file);
	const target = parsePlatformTarget(chosen);
	if (built === null || target === null || built.os !== target.os) return false;
	return (
		agree(built.cpu, target.cpu) && (target.libc === undefined || built.libc === target.libc)
	);
};

/**
 * Whether `edge` of `parent` leads to `pkg`: its target names it, which
 * for an alias is not the edge's own name.
 */
const leadsTo = (
	edge: Edge,
	parent: ResolvedPackage,
	pkg: ResolvedPackage,
	ecosystems: Ecosystems,
): boolean => {
	const target = ecosystemOf(parent.ecosystem, ecosystems).edgeTarget(edge);
	return target._tag === "Registry" && target.name === pkg.name;
};

/**
 * How each package of `resolution` was reached. An edge narrows when its
 * ecosystem's `narrowsAlong` says narrowing leaves out the package it leads
 * to, and a root narrows when every root naming it came from a lockfile
 * whose edge to it narrows. A reason whose edge the parent's manifest does
 * not declare, as a lockfile may pin, is an edge that does not narrow, and
 * one whose parent cannot be found counts as reached by a spec, so a
 * narrowing is never promised to leave out a package it may keep.
 */
const graphOf = (resolution: Resolution, ecosystems: Ecosystems): Graph => {
	const byPrinted = new Map(
		resolution.packages.map((pkg) => [formatPackage(pkg, ecosystems), pkg]),
	);
	// Each root's spec as its reasons print it, and whether narrowing may leave it out.
	const rootNarrows = new Map<string, boolean>();
	for (const root of resolution.roots) {
		const printed = formatSpec(root.spec, ecosystems);
		const narrows =
			root.edge !== undefined &&
			ecosystemOf(root.ecosystem, ecosystems).narrowsAlong(root.edge);
		rootNarrows.set(printed, (rootNarrows.get(printed) ?? true) && narrows);
	}
	const unconditional: Arrival = { _tag: "Root", narrows: false };
	const platforms = new Map<PackageKey, ReadonlyArray<string>>();
	const arrivals = new Map<PackageKey, ReadonlyArray<Arrival>>();
	for (const pkg of resolution.packages) {
		const ecosystem = ecosystemOf(pkg.ecosystem, ecosystems);
		platforms.set(keyOf(pkg), [
			...new Set(
				pkg.manifest.dists.flatMap((dist) => ecosystem.filePlatforms(pkg.manifest, dist)),
			),
		]);
		arrivals.set(
			keyOf(pkg),
			pkg.reasons.map((reason): Arrival => {
				if (reason._tag === "Root")
					return { _tag: "Root", narrows: rootNarrows.get(reason.spec) ?? false };
				const parent = byPrinted.get(reason.from);
				const edge = parent?.manifest.edges.find(
					(each) => each.label === reason.label && leadsTo(each, parent, pkg, ecosystems),
				);
				if (parent === undefined) return unconditional;
				return {
					_tag: "Edge",
					from: keyOf(parent),
					narrows:
						edge !== undefined &&
						ecosystemOf(parent.ecosystem, ecosystems).narrowsAlong(edge),
				};
			}),
		);
	}
	return { platforms, arrivals };
};

/**
 * The packages a bundle narrowed to `platform` keeps: each root, and each
 * package an edge of a kept package reaches, unless the root or edge narrows
 * and the package is built only for other platforms.
 */
const keptFor = (platform: string, graph: Graph): ReadonlySet<PackageKey> => {
	const fits = (key: PackageKey) => {
		const built = graph.platforms.get(key) ?? [];
		return built.length === 0 || built.some((each) => fitsPlatform(each, platform));
	};
	const kept = new Set<PackageKey>();
	let grew = true;
	while (grew) {
		grew = false;
		for (const [key, arrivals] of graph.arrivals) {
			if (kept.has(key)) continue;
			const reached = arrivals.some(
				(arrival) =>
					(arrival._tag === "Root" || kept.has(arrival.from)) &&
					(!arrival.narrows || fits(key)),
			);
			if (reached) {
				kept.add(key);
				grew = true;
			}
		}
	}
	return kept;
};

/**
 * The files of `resolution` its ecosystems name a platform for, each once.
 * A file two versions share keeps the platforms either names.
 */
const platformSpecificFiles = (
	resolution: Resolution,
	ecosystems: Ecosystems,
): ReadonlyArray<MeasuredFile> => {
	const byKey = new Map<string, MeasuredFile>();
	for (const pkg of resolution.packages) {
		const ecosystem = ecosystemOf(pkg.ecosystem, ecosystems);
		for (const dist of pkg.manifest.dists) {
			const platforms = ecosystem.filePlatforms(pkg.manifest, dist);
			if (platforms.length === 0) continue;
			const key = `${pkg.ecosystem} ${dist.tarball}`;
			const known = byKey.get(key);
			byKey.set(
				key,
				known === undefined
					? {
							pkg,
							dist,
							platforms,
							size: dist.size,
							bound: dist.size === undefined ? ecosystem.sizeBound(dist) : undefined,
							owners: [keyOf(pkg)],
							stays: ecosystem.staysOffPlatform(pkg.manifest, dist),
						}
					: {
							...known,
							platforms: [...new Set([...known.platforms, ...platforms])],
							owners: [...known.owners, keyOf(pkg)],
							stays: known.stays || ecosystem.staysOffPlatform(pkg.manifest, dist),
						},
			);
		}
	}
	return [...byKey.values()];
};

/**
 * The registry's answer for each file without a known size, or the file as it
 * was. The phase is announced only when some registry can be asked.
 */
const probed = (
	files: ReadonlyArray<MeasuredFile>,
	concurrency: number,
): Effect.Effect<ReadonlyArray<MeasuredFile>, never, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		// Each file with no size, beside its registry's way of asking, where it has one.
		const askable = new Map<MeasuredFile, NonNullable<Registry.Service["size"]>>();
		for (const file of files) {
			const { size } = yield* registryFor(file.pkg.ecosystem);
			if (file.size === undefined && size !== undefined) askable.set(file, size);
		}
		if (askable.size === 0) return files;
		yield* Progress.emit({ _tag: "PhaseStarted", phase: Phase.Measure, total: askable.size });
		const answered = yield* Effect.forEach(
			files,
			(file) => {
				const ask = askable.get(file);
				return ask === undefined
					? Effect.succeed(file)
					: ask(file.pkg.manifest, file.dist, file.pkg.registry).pipe(
							Effect.orElseSucceed(() => undefined),
							Effect.map((size) => (size === undefined ? file : { ...file, size })),
						);
			},
			{ concurrency },
		);
		yield* Progress.emit({ _tag: "PhaseCompleted", phase: Phase.Measure });
		return answered;
	});

/**
 * What `files` come to, a file without a size counted at its bound;
 * `exactBytes`, with it counted as nothing; whether every one has a size;
 * and whether every one has a size or a bound.
 */
const total = (files: ReadonlyArray<MeasuredFile>) => {
	let bytes = 0;
	let exactBytes = 0;
	for (const file of files) {
		bytes += file.size ?? file.bound ?? 0;
		exactBytes += file.size ?? 0;
	}
	return {
		bytes,
		exactBytes,
		exact: files.every((file) => file.size !== undefined),
		complete: unknownOf(files).length === 0,
	};
};

/**
 * Each platform a file names, with what a bundle narrowed to it would hold of
 * the files: those of the packages it keeps that are built for it, or that
 * stay whatever the platforms.
 */
/** `platform` without its libc, or `undefined` when it names none. */
const withoutLibc = (platform: string): string | undefined => {
	const target = parsePlatformTarget(platform);
	return target?.libc === undefined
		? undefined
		: [target.os, target.cpu].filter((part) => part !== undefined).join("-");
};

/**
 * What a bundle narrowed to each platform a file is built for would hold. A
 * platform naming a libc is left out where narrowing to it holds just what
 * narrowing to the platform without one holds, so files built for every libc
 * add no row per libc.
 */
const byPlatform = (
	files: ReadonlyArray<MeasuredFile>,
	graph: Graph,
): ReadonlyArray<PlatformBytes> => {
	const rows = [...new Set(files.flatMap((file) => file.platforms))]
		.toSorted()
		.map((platform): PlatformBytes => {
			const kept = keptFor(platform, graph);
			const { bytes, exact, complete } = total(
				files.filter(
					(file) =>
						file.owners.some((owner) => kept.has(owner)) &&
						(file.stays ||
							file.platforms.some((built) => fitsPlatform(built, platform))),
				),
			);
			return { platform, bytes, exact, complete };
		});
	return rows.filter((row) => {
		const anyLibc = rows.find((other) => other.platform === withoutLibc(row.platform));
		return (
			anyLibc === undefined ||
			anyLibc.bytes !== row.bytes ||
			anyLibc.exact !== row.exact ||
			anyLibc.complete !== row.complete
		);
	});
};

/**
 * Measures the platform-specific files of `resolution` against the size
 * threshold `options` gives, or `DEFAULT_PLATFORM_THRESHOLD` where it gives
 * none. A file counts at its `size`, or at its ecosystem's `sizeBound`. When
 * those cross the threshold, or a file has neither, the registry is asked the
 * size of each file that has no `size`. `undefined` when the threshold is `0`,
 * which measures nothing.
 */
const measurePlatformFiles = (
	resolution: Resolution,
	options: ThresholdOptions,
): Effect.Effect<PlatformFiles | undefined, never, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const threshold = options.platformThreshold ?? DEFAULT_PLATFORM_THRESHOLD;
		if (threshold <= 0) return undefined;
		const limit = threshold * MEGABYTE;

		const listed = platformSpecificFiles(resolution, options.ecosystems);
		const files =
			total(listed).bytes > limit || unknownOf(listed).length > 0
				? yield* probed(listed, Math.max(1, options.concurrency))
				: listed;

		const { bytes, exactBytes, exact, complete } = total(files);
		return {
			files: files.length,
			bytes,
			exactBytes,
			bounded: [
				...new Set(
					files.flatMap((file) =>
						file.size === undefined && file.bound !== undefined
							? file.pkg.ecosystem
							: [],
					),
				),
			],
			unknown: unknownOf(files).length,
			exact,
			complete,
			ecosystems: [...new Set(files.map((file) => file.pkg.ecosystem))],
			platforms: byPlatform(files, graphOf(resolution, options.ecosystems)),
			threshold,
			thresholdGiven: options.platformThreshold !== undefined,
			exceeded: bytes > limit,
		};
	});

/**
 * `resolution` with its platform-specific files measured, as `plan` returns
 * it. Fails with `PlatformThresholdError` when the run gave a threshold and
 * the files come to more than it allows even at the least they can be.
 */
export const withPlatformFiles = (
	resolution: Resolution,
	options: ThresholdOptions,
): Effect.Effect<Resolution, PlatformThresholdError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const platformFiles = yield* measurePlatformFiles(resolution, options);
		if (platformFiles === undefined) return resolution;
		if (
			platformFiles.thresholdGiven &&
			platformFiles.exactBytes > platformFiles.threshold * MEGABYTE
		) {
			return yield* Effect.fail(new PlatformThresholdError(platformFiles));
		}
		return { ...resolution, platformFiles };
	});
