import type { ValueOf } from "../types/value-of.js";

/** The phases a bundle run moves through, in order. */
export const Phase = {
	Preflight: "preflight",
	Resolve: "resolve",
	/** Asking the registries how large the platform-specific files are, which only some runs need. */
	Measure: "measure",
	Download: "download",
	Archive: "archive",
	Done: "done",
} as const;

export type Phase = ValueOf<typeof Phase>;
