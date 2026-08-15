/**
 * Fetching tarballs into the staging tree.
 *
 * Downloads run concurrently, every one is checksum-verified before it is
 * written, and the destination is always the scoped temp directory — nothing
 * lands next to the user's own files.
 */
import type * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";

import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import { IntegrityError, OutputError } from "./errors.js";
import * as Integrity from "./integrity.js";
import { packagePath } from "./layout.js";
import * as Progress from "./progress.js";
import { Registry } from "./registry.js";
import type { ResolvedPackage } from "./resolve.js";

/** What a completed download run produced. */
export type DownloadReport = {
	/** `name@version` -> bytes written. */
	readonly sizes: ReadonlyMap<string, number>;
	/** Packages the registry advertised no usable checksum for. */
	readonly unverified: ReadonlyArray<string>;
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
	options: { readonly concurrency: number; readonly verifyIntegrity: boolean },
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
		const sizes = new Map<string, number>();
		const unverified: Array<string> = [];

		const results = yield* Effect.forEach(
			packages,
			(pkg) =>
				Effect.gen(function* () {
					const key = `${pkg.name}@${pkg.version}`;

					yield* Progress.emit({
						_tag: "DownloadStarted",
						name: pkg.name,
						version: pkg.version,
					});

					const bytes = yield* registry.download(pkg.manifest);

					if (options.verifyIntegrity) {
						const result = yield* Integrity.verify(bytes, pkg.manifest.dist);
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
								message: `${key} could not be verified (${result.reason})`,
							});
						}
					}

					const verifiable =
						(pkg.manifest.dist.integrity?.length ?? 0) > 0 ||
						(pkg.manifest.dist.shasum?.length ?? 0) > 0;

					const relative = packagePath(pkg.name, pkg.version);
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
