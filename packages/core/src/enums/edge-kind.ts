import type { ValueOf } from "../types/value-of.js";

/**
 * Why one package depends on another.
 *
 * `EdgeKind` and `LockedRootKind` are one concept in two parts, which is why
 * they share a file: `Dev` exists only at the top level, because lockfiles
 * record dev dependencies for the project alone — a transitive devDependency is
 * never installed, so it is never locked.
 */
export const EdgeKind = {
	Prod: "prod",
	Optional: "optional",
	Peer: "peer",
} as const;

export type EdgeKind = ValueOf<typeof EdgeKind>;

/** The kind that only a direct dependency of the locked project can have. */
export const DirectOnlyKind = {
	Dev: "dev",
} as const;

export type DirectOnlyKind = ValueOf<typeof DirectOnlyKind>;

/** Why a direct dependency of the locked project is a root. */
export const LockedRootKind = {
	...EdgeKind,
	...DirectOnlyKind,
} as const;

export type LockedRootKind = ValueOf<typeof LockedRootKind>;
