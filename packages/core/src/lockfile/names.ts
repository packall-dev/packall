import { LockfileFormat } from "../enums/lockfile-format.js";

/**
 * The file name each supported manager writes, in detection order.
 *
 * Ordered: `package-lock.json` before `npm-shrinkwrap.json` before pnpm's and
 * bun's, so a directory holding several is searched the way npm itself would.
 */
export const formatByLockfileName = {
	"package-lock.json": LockfileFormat.Npm,
	"npm-shrinkwrap.json": LockfileFormat.Npm,
	"pnpm-lock.yaml": LockfileFormat.Pnpm,
	"bun.lock": LockfileFormat.Bun,
} as const satisfies Record<string, LockfileFormat>;

/** The names a given manager writes. */
export const lockfileNamesFor = (format: LockfileFormat): ReadonlyArray<string> =>
	Object.entries(formatByLockfileName).flatMap(([name, candidate]) =>
		candidate === format ? name : [],
	);
