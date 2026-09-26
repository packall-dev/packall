import type { EcosystemId } from "../enums/ecosystem-id.js";
import type { PackageSpec } from "../spec.js";

/**
 * The rules of one package ecosystem, answered as if it were the only one in
 * the run.
 */
export type Ecosystem = {
	readonly id: EcosystemId;
	/**
	 * Parses a spec written in this ecosystem's own syntax, with no prefix:
	 * `react@^19`, never `npm:react@^19`.
	 *
	 * @throws {InvalidSpecError} when `text` is not a valid spec.
	 */
	readonly parseSpec: (text: string) => PackageSpec;
};
