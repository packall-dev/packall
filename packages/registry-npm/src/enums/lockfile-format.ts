import type { ValueOf } from "@packall/core";

/** Which package manager wrote a lockfile. */
export const LockfileFormat = {
	Npm: "npm",
	Pnpm: "pnpm",
	Bun: "bun",
} as const;

export type LockfileFormat = ValueOf<typeof LockfileFormat>;
