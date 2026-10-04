import type * as Result from "effect/Result";

import type { InputFileKind } from "../enums/input-file-kind.js";
import type {
	InvalidInputFileError,
	InvalidSpecError,
	LockfileError,
	UnrecognizedInputFileError,
} from "../errors.js";
import type { LockedTree } from "../lockfile/types.js";
import type { PackageSpec } from "../spec.js";

/** What an ecosystem read from an input file. */
export type InputFileResult = {
	readonly kind: InputFileKind;
	readonly specs: ReadonlyArray<PackageSpec>;
	/** Entries that were recognised but cannot be bundled from a registry. */
	readonly warnings: ReadonlyArray<string>;
	/**
	 * The pinned graph, set only for a lockfile.
	 *
	 * `specs` carries the same roots for display, but a lockfile run must resolve
	 * from this — see `locked-resolve` for why re-resolving the roots' ranges
	 * would quietly produce a different bundle.
	 */
	readonly lockfile?: LockedTree | undefined;
	/**
	 * Names from the blocks a package.json always installs — `dependencies` and,
	 * unless `--prod`, `devDependencies`.
	 *
	 * Used to check a lockfile against the manifest beside it. Deliberately
	 * excludes optional and peer entries: both are legitimately absent from a
	 * lockfile (an optional dependency that failed to build, a peer the consumer
	 * is expected to supply), so including them would turn a useful staleness
	 * check into a false alarm.
	 */
	readonly required?: ReadonlyArray<string> | undefined;
};

/** How an input file is read: which of its entries become root specs. */
export type InputFileOptions = {
	/**
	 * Include `devDependencies`.
	 *
	 * On by default: if you are pointing this tool at a package.json, you are
	 * almost certainly trying to make that project installable behind the
	 * firewall, and a project without its dev tooling does not build. `--prod`
	 * turns it off.
	 */
	readonly includeDev: boolean;
	/**
	 * For a lockfile, which workspace member's dependencies are the roots.
	 *
	 * Set when a package.json found its lockfile by walking up: the file then
	 * covers the whole repository, and only one member of it was asked for.
	 */
	readonly importer?: string | undefined;
};

/** One file name an ecosystem's lockfiles are written under. */
export type LockfileName = {
	/** The file name: `package-lock.json`. */
	readonly name: string;
	/**
	 * The tool that writes the file, which is also the `--lockfile` value that
	 * asks for it: `npm`. Several names may share one.
	 */
	readonly format: string;
};

/**
 * The rules of one package ecosystem, answered as if it were the only one in
 * the run.
 *
 * Each implementation lives with its ecosystem's registry backend, and the
 * application composes the ones it supports into a router with
 * `makeEcosystems`.
 */
export abstract class Ecosystem {
	/** Names the ecosystem, and is the prefix that selects it: `npm` in `npm:react`. */
	abstract readonly id: string;

	/**
	 * The lockfiles this ecosystem reads, in the order a directory holding
	 * several is searched.
	 */
	abstract readonly lockfiles: ReadonlyArray<LockfileName>;

	/**
	 * Parses a spec written in this ecosystem's own syntax, with no prefix:
	 * `react@^19`, never `npm:react@^19`. Fails with `InvalidSpecError` when
	 * `text` is not a valid spec.
	 */
	abstract parseSpec(text: string): Result.Result<PackageSpec, InvalidSpecError>;

	/**
	 * Writes a package at one version the way this ecosystem does, with no
	 * prefix: `react@19.2.8`, never `npm:react@19.2.8`.
	 */
	abstract formatPackage(name: string, version: string): string;

	/**
	 * Reads the content of an input file: one of this ecosystem's manifests or
	 * lockfiles. The content decides which, and `filePath` only names the file
	 * in an error.
	 *
	 * Fails with `UnrecognizedInputFileError` when the content is no file this
	 * ecosystem reads. Fails with `InvalidInputFileError` when the run cannot
	 * use the file: it is empty or malformed, it is a format the ecosystem knows
	 * and does not read, or it holds nothing to bundle. Fails with
	 * `LockfileError` when a lockfile this ecosystem reads cannot be parsed.
	 */
	abstract readInputFile(
		filePath: string,
		content: string,
		options: InputFileOptions,
	): Result.Result<
		InputFileResult,
		InvalidInputFileError | UnrecognizedInputFileError | LockfileError
	>;
}
