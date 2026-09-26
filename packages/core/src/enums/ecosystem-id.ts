import type { ValueOf } from "../types/value-of.js";

/**
 * The package ecosystems a run can draw from, each named for its registry
 * rather than for a tool that installs from it.
 */
export const EcosystemId = {
	Npm: "npm",
} as const;

export type EcosystemId = ValueOf<typeof EcosystemId>;

export const EcosystemIds: ReadonlyArray<EcosystemId> = Object.values(EcosystemId);
