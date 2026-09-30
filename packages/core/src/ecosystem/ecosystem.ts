import type * as Result from "effect/Result";

import type { InvalidSpecError } from "../errors.js";
import type { PackageSpec } from "../spec.js";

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
}
