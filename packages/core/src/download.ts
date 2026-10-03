import type * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";

import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { formatPackage } from "./ecosystem/ecosystems.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import { IntegrityError, OutputError } from "./errors.js";
import * as Integrity from "./integrity.js";
import { distPath } from "./layout.js";
import * as Progress from "./progress.js";
import { Registry } from "./registry.js";
import type { PackageKey, ResolvedPackage } from "./resolve.js";
import { keyOf } from "./resolve.js";

/** What a completed download run produced. */
export type DownloadReport = {
	/** Bytes written, by package key. */
	readonly sizes: ReadonlyMap<PackageKey, number>;
	/** Keys of the packages the registry advertised no usable checksum for. */
	readonly unverified: ReadonlyArray<PackageKey>;
	readonly totalBytes: number;
};

/**
 * Downloads every package into `destDir`, laid out the way a registry serves
 * them.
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
	},
): Effect.Effect<
	DownloadReport,
	BundlerError | PlatformError,
	Registry | Progress.Progress | FileSystem.FileSystem | Path.Path | Crypto.Crypto
> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const registry = yield* Registry;

		yield* Progress.emit({
			_tag: "PhaseStarted",
			phase: Phase.Download,
			total: packages.length,
		});

		let completed = 0;
		const sizes = new Map<PackageKey, number>();
		const unverified: Array<PackageKey> = [];

		const results = yield* Effect.forEach(
			packages,
			(pkg) =>
				Effect.gen(function* () {
					const key = keyOf(pkg);

					yield* Progress.emit({
						_tag: "DownloadStarted",
						name: pkg.name,
						version: pkg.version,
					});

					const dist = pkg.manifest.dists[0];
					const bytes = yield* registry.download(pkg.manifest, dist);

					if (options.verifyIntegrity) {
						const result = yield* Integrity.verify(bytes, dist);
						if (result._tag === "Mismatch") {
							return yield* Effect.fail(
								new IntegrityError(
									pkg.name,
									pkg.version,
									result.expected,
									result.actual,
								),
							);
						}
						if (result._tag === "Unverifiable") {
							yield* Progress.emit({
								_tag: "Warning",
								message: `${formatPackage(pkg, options.ecosystems)} could not be verified (${result.reason})`,
							});
						}
					}

					const verifiable =
						(dist.integrity?.length ?? 0) > 0 || (dist.shasum?.length ?? 0) > 0;

					const relative = distPath(pkg.name, dist);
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
						.writeFile(target, bytes)
						.pipe(
							Effect.mapError(
								(cause) =>
									new OutputError(target, "could not write tarball", { cause }),
							),
						);

					// Counting here rather than inside the concurrent body would be
					// wrong; each fiber increments as it finishes, which is what makes
					// the progress counter monotonic.
					completed += 1;
					yield* Progress.emit({
						_tag: "DownloadCompleted",
						name: pkg.name,
						version: pkg.version,
						bytes: bytes.byteLength,
						completedCount: completed,
						totalCount: packages.length,
					});

					return { key, bytes: bytes.byteLength, verifiable } as const;
				}),
			{ concurrency: options.concurrency },
		);

		for (const result of results) {
			sizes.set(result.key, result.bytes);
			if (!result.verifiable) unverified.push(result.key);
		}

		yield* Progress.emit({ _tag: "PhaseCompleted", phase: Phase.Download });

		return {
			sizes,
			unverified,
			totalBytes: results.reduce((sum, result) => sum + result.bytes, 0),
		};
	});
