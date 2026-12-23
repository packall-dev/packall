import { LockfileFormat } from "../enums/lockfile-format.js";

/**
 * The file name each supported manager writes, in the order packall looks for them:
 * `package-lock.json` before `npm-shrinkwrap.json`, then pnpm's and bun's.
 */
export const formatByLockfileName = {
	"package-lock.json": LockfileFormat.Npm,
	"npm-shrinkwrap.json": LockfileFormat.Npm,
	"pnpm-lock.yaml": LockfileFormat.Pnpm,
	"bun.lock": LockfileFormat.Bun,
} as const satisfies Record<string, LockfileFormat>;

export const lockfileNamesFor = (format: LockfileFormat): ReadonlyArray<string> =>
	Object.entries(formatByLockfileName).flatMap(([name, candidate]) =>
		candidate === format ? name : [],
	);
