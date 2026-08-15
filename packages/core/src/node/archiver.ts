/**
 * The Node `Archiver`, backed by `node-tar`.
 *
 * Behind `@packall/core/node` rather than the main barrel: importing
 * `@packall/core` must not drag `node-tar` — and through it `node:fs` — into a
 * browser bundle. Anything running on Node reaches for this explicitly.
 *
 * Uses `node-tar`, the same library npm itself packs with. Writing a USTAR
 * encoder by hand would be a fun afternoon and a bad idea: scoped package
 * paths routinely exceed the 100-byte name field, so correctness depends on
 * prefix-splitting and PAX headers that `tar` already gets right.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type { PlatformError } from "effect/PlatformError";
import { create } from "tar";

import type { ArchiveResult, CreateArchiveOptions } from "../archive.js";
import { Archiver } from "../archive.js";
import { ArchiveError } from "../errors.js";

const createArchive = (
	options: CreateArchiveOptions,
): Effect.Effect<ArchiveResult, ArchiveError | PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;

		yield* Effect.tryPromise({
			try: () =>
				create(
					{
						gzip: options.gzipLevel === undefined ? true : { level: options.gzipLevel },
						file: options.outPath,
						cwd: options.cwd,
						// Normalises uid/gid/mtime so the same inputs produce byte-identical
						// output — which matters when a security team wants to diff two
						// bundles or re-derive one from a manifest.
						portable: true,
						// Undo the `./` added below, so recorded entry names stay exactly
						// the registry paths the manifest lists.
						onWriteEntry: (entry) => {
							entry.path = entry.path.replace(/^\.\//, "");
						},
					},
					// Sorted so archive order is stable across runs and platforms.
					options.entries.toSorted().map(dotSlash),
				),
			catch: (cause) => new ArchiveError(options.outPath, describe(cause), { cause }),
		});

		const info = yield* fs.stat(options.outPath);

		return { path: options.outPath, bytes: Number(info.size) };
	});

/** The Node packing backend. */
export const layerArchiver: Layer.Layer<Archiver> = Layer.succeed(Archiver)({
	create: createArchive,
});

/**
 * Guards every entry against tar's `@` convention.
 *
 * In a tar file list, a leading `@` means "splice in the entries of this other
 * archive" — a GNU convention `node-tar` implements by stripping the `@` and
 * looking for what is left. Every scoped package is a top-level entry starting
 * with `@`, so this hit the bundler in both possible ways:
 *
 * - `@oxc-project` became `oxc-project`, which does not exist, and the run died
 *   with an ENOENT naming a path that appears nowhere in the staging tree.
 * - `@esbuild` became `esbuild`, which *does* exist — the unscoped package of
 *   the same name sitting right next to it. No error, and every scoped tarball
 *   silently missing from a bundle that reported success. That is the dangerous
 *   one: you would not find out until the install failed behind the firewall.
 *
 * `./@scope` is not subject to the convention and resolves identically.
 *
 * Any other backend has to answer this question too — the browser writer must
 * be held to the same test.
 */
const dotSlash = (entry: string): string => (entry.startsWith("./") ? entry : `./${entry}`);

const describe = (cause: unknown): string =>
	cause instanceof Error ? cause.message : String(cause);
