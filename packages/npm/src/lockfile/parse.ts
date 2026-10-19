import type { LockedTree } from "@packall/core";
import { LockfileError } from "@packall/core";
import type { NpmEdgeMetadata } from "../enums/edge-kind.js";
import { LockfileFormat } from "../enums/lockfile-format.js";
import { parseBunLockfile } from "./bun.js";
import { detectLockfile } from "./detect.js";
import { parseNpmLockfile } from "./npm.js";
import { parsePnpmLockfile } from "./pnpm.js";

/** Options for reading a lockfile. */
export type LockfileParseOptions = {
	/**
	 * Which workspace member's dependencies become the roots, as a path relative
	 * to the lockfile in POSIX form — `"packages/core"`, or `"."` for the project
	 * at the lockfile's own level.
	 *
	 * Left undefined, every workspace member in the file contributes, which is
	 * what pointing `--file` straight at a lockfile should mean. It matters when
	 * a package.json found a lockfile by walking *up*: the file then pins the
	 * whole repository, and only one member of it was asked for.
	 */
	readonly importer?: string | undefined;
};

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
): LockedTree<NpmEdgeMetadata> => {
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
