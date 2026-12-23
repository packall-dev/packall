import type { ValueOf } from "@packall/core";

/**
 * Why one package depends on another, which is also the label an edge of that kind carries into a
 * reason: `optional` in `optional:esbuild@0.23.0`.
 */
export const EdgeKind = {
	Prod: "prod",
	Optional: "optional",
	Peer: "peer",
} as const;

export type EdgeKind = ValueOf<typeof EdgeKind>;

/**
 * Lockfiles record dev dependencies for the project alone, so only a direct dependency has this
 * kind.
 */
export const DirectOnlyKind = {
	Dev: "dev",
} as const;

export type DirectOnlyKind = ValueOf<typeof DirectOnlyKind>;

export const LockedRootKind = {
	...EdgeKind,
	...DirectOnlyKind,
} as const;

export type LockedRootKind = ValueOf<typeof LockedRootKind>;

/** The rules read this kind, never the label a reason prints. */
export type NpmEdgeMetadata = { readonly kind: LockedRootKind };
