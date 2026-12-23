import type { ValueOf } from "../types/value-of.js";

/** In the order a run moves through them. */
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
