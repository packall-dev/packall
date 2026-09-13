import { LockfileFormat } from "../enums/lockfile-format.js";
import { LockfileError } from "../errors.js";
import { parseBunLockfile } from "./bun.js";
import { detectLockfile } from "./detect.js";
import { parseNpmLockfile } from "./npm.js";
import { parsePnpmLockfile } from "./pnpm.js";
import type { LockedTree, LockfileParseOptions } from "./types.js";

/**
 * Parses lockfile content into a flat graph.
 *
 * Throws `LockfileError`; the caller is expected to be inside an `Effect.try`.
 */
export const parseLockfile = (
	path: string,
	content: string,
	format?: LockfileFormat,
	options: LockfileParseOptions = {},
): LockedTree => {
	const resolved = format ?? resolveFormat(path, content);
	const importer = options.importer;
	switch (resolved) {
		case LockfileFormat.Npm:
			return parseNpmLockfile(path, content, importer);
		case LockfileFormat.Pnpm:
			return parsePnpmLockfile(path, content, importer);
		case LockfileFormat.Bun:
			return parseBunLockfile(path, content, importer);
	}
};

const resolveFormat = (path: string, content: string): LockfileFormat => {
	const detected = detectLockfile(content);
	if (detected._tag === "Supported") return detected.format;
	if (detected._tag === "Unsupported") {
		throw new LockfileError(path, `${detected.label} — ${detected.hint}`);
	}
	throw new LockfileError(
		path,
		"content does not look like a package-lock.json, pnpm-lock.yaml or bun.lock",
	);
};
