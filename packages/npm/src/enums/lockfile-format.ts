import type { ValueOf } from "@packall/core";

export const LockfileFormat = {
	Npm: "npm",
	Pnpm: "pnpm",
	Bun: "bun",
} as const;

export type LockfileFormat = ValueOf<typeof LockfileFormat>;
