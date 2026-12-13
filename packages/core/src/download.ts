import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";

import { checkDestinations, possibleAliases } from "./destinations.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { formatPackage } from "./ecosystem/ecosystems.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import { IntegrityError, OutputError } from "./errors.js";
import * as Integrity from "./integrity.js";
import type { Inventory, StagedFile } from "./inventory.js";
import { enginePayloadId } from "./inventory.js";
import * as Progress from "./progress.js";
import type { PackageDist } from "./registry.js";
import type { Registries } from "./registry.js";
import { registryFor } from "./registry.js";
import type { PackageKey, ResolvedPackage } from "./resolve.js";
import { keyOf } from "./resolve.js";
import { diagnosticText } from "./utils/diagnostic-text.js";

/** What a completed download run produced. */
export type DownloadReport = {
	readonly staged: ReadonlyMap<string, StagedFile>;
	/** Bytes written for each package, by package key: one number for each of its files, in the order of `dists`. */
	readonly sizes: ReadonlyMap<PackageKey, ReadonlyArray<number>>;
	/** One key per package with a file lacking a supported checksum, even when verification is off. */
	readonly unverified: ReadonlyArray<PackageKey>;
	/** Number of such files in each package in `unverified`. */
	readonly unverifiedFiles: ReadonlyMap<PackageKey, number>;
	readonly totalBytes: number;
};

// A registry tree is convenient for inspection, but two independent archives
// may put different bytes at the same path. Give each file a slot in that case.
const stagingPaths = (plans: readonly Inventory[], windows: boolean) => {
	const nested = plans.length > 1;
	const paths = new Map<string, string>();
	for (const plan of plans) {
		for (const { id, placement } of plan.payloads) {
			if (placement._tag !== "Movable")
				throw new OutputError("stage", "expected an engine payload");
			paths.set(
				id,
				nested ? `${plan.registration}/${placement.treePath}` : placement.treePath,
			);
		}
	}
	const names = [...paths.values()];
	try {
		checkDestinations(names, windows);
		if (possibleAliases(names).length === 0) return paths;
	} catch (error) {
		if (!(error instanceof OutputError)) throw error;
	}
	return new Map([...paths.keys()].map((id, index) => [id, String(index)]));
};

/**
 * Downloads every file of every package into `destDir`.
 * Progress counts packages, and a package is complete when its last file is
 * written.
 *
 * `verifyIntegrity` defaulting to on is deliberate: a corrupt tarball that
 * makes it into a corporate registry is far more expensive than a failed run.
 */
export const downloadAll = (
	packages: ReadonlyArray<ResolvedPackage>,
	destDir: string,
	options: {
		readonly concurrency: number;
		readonly verifyIntegrity: boolean;
		readonly ecosystems: Ecosystems;
		readonly plans: readonly Inventory[];
	},
): Effect.Effect<
	DownloadReport,
	BundlerError | PlatformError,
	Registries | Progress.Progress | FileSystem.FileSystem | Path.Path | Digest.Digest
> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const paths = yield* Effect.try({
			try: () => stagingPaths(options.plans, path.sep === "\\"),
			catch: (cause) =>
				cause instanceof OutputError
					? cause
					: new OutputError(destDir, "invalid staging paths", { cause }),
		});

		yield* Progress.emit({
			_tag: "PhaseStarted",
			phase: Phase.Download,
			total: packages.length,
		});

		/** Fetches, checks and stages one file, and names it in a message when its package has others. */
		const stage = (pkg: ResolvedPackage, dist: PackageDist, index: number) =>
			Effect.gen(function* () {
				const alone = pkg.manifest.dists.length === 1;
				const registry = yield* registryFor(pkg.ecosystem);
				const bytes = yield* registry.download(pkg.manifest, dist, pkg.registry);

				const verification = options.verifyIntegrity
					? yield* Integrity.verifyWithEvidence(bytes, dist.hashes)
					: ({ _tag: "Skipped" } as const);
				if (verification._tag === "Mismatch") {
					return yield* Effect.fail(
						new IntegrityError(
							pkg.name,
							pkg.version,
							verification.expected,
							verification.actual,
							alone ? undefined : dist.filename,
						),
					);
				}
				if (verification._tag === "Unverifiable") {
					const printed = formatPackage(pkg, options.ecosystems);
					yield* Progress.emit({
						_tag: "Warning",
						message: `${alone ? printed : `${dist.filename} of ${printed}`} could not be verified (${diagnosticText(verification.reason)})`,
					});
				}

				const relative = paths.get(enginePayloadId(keyOf(pkg), index));
				if (relative === undefined)
					return yield* Effect.fail(new OutputError(destDir, "missing staging path"));
				const target = path.join(destDir, ...relative.split("/"));

				yield* fs
					.makeDirectory(path.dirname(target), { recursive: true })
					.pipe(
						Effect.mapError(
							(cause) =>
								new OutputError(
									path.dirname(target),
									"could not create directory",
									{ cause },
								),
						),
					);
				yield* fs
					.writeFile(target, bytes, { flag: "wx" })
					.pipe(
						Effect.mapError(
							(cause) =>
								new OutputError(target, "could not write tarball", { cause }),
						),
					);

				const file: StagedFile = { path: target, bytes: bytes.byteLength, verification };
				const verifiable =
					verification._tag === "Skipped"
						? Integrity.hasSupportedHash(dist.hashes)
						: verification._tag === "Verified";
				return { file, verifiable };
			});

		let completed = 0;
		const staged = new Map<string, StagedFile>();
		const sizes = new Map<PackageKey, ReadonlyArray<number>>();
		const unverified: Array<PackageKey> = [];
		const unverifiedFiles = new Map<PackageKey, number>();
		let totalBytes = 0;

		const results = yield* Effect.forEach(
			packages,
			(pkg) =>
				Effect.gen(function* () {
					yield* Progress.emit({
						_tag: "DownloadStarted",
						...Progress.packageFields(pkg, options.ecosystems),
					});

					// One file at a time, so `concurrency` stays the number of
					// requests in flight however many files a package has.
					const files = yield* Effect.forEach(pkg.manifest.dists, (dist, index) =>
						stage(pkg, dist, index),
					);
					const bytes = files.reduce((sum, { file }) => sum + file.bytes, 0);

					// Count the package when its last file finishes so the progress
					// counter reflects completions even when fibers finish out of order.
					completed += 1;
					yield* Progress.emit({
						_tag: "DownloadCompleted",
						...Progress.packageFields(pkg, options.ecosystems),
						bytes,
						completedCount: completed,
						totalCount: packages.length,
					});

					return { key: keyOf(pkg), files, bytes } as const;
				}),
			{ concurrency: options.concurrency },
		);

		for (const result of results) {
			for (const [index, { file }] of result.files.entries()) {
				staged.set(enginePayloadId(result.key, index), file);
			}
			sizes.set(
				result.key,
				result.files.map(({ file }) => file.bytes),
			);
			totalBytes += result.bytes;

			const unverifiable = result.files.filter((file) => !file.verifiable).length;
			if (unverifiable === 0) continue;
			unverified.push(result.key);
			unverifiedFiles.set(result.key, unverifiable);
		}

		yield* Progress.emit({ _tag: "PhaseCompleted", phase: Phase.Download });

		return { staged, sizes, unverified, unverifiedFiles, totalBytes };
	});
