import type { ValueOf } from "../types/value-of.js";

/** Why an `OutputError` stopped the run. */
export const OutputProblem = {
	/** Files the run would write are already there, and nothing allowed replacing them. */
	Exists: "exists",
	/** Two outputs of the run would have the same name. */
	NameConflict: "name-conflict",
	/** Creating the output directory or writing into it failed. */
	Write: "write",
} as const;

export type OutputProblem = ValueOf<typeof OutputProblem>;
