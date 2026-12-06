import type { ValueOf } from "@packall/core";

/** Which kind of lock a lockfile is, which is also the `--lockfile` value that asks for it. */
export const LockfileFormat = {
	Pylock: "pylock",
	Uv: "uv",
} as const;

export type LockfileFormat = ValueOf<typeof LockfileFormat>;
