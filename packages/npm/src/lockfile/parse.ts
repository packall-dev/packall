import type { LockedTree } from "@packall/core";
import { LockfileError } from "@packall/core";
import type { NpmEdgeMetadata } from "../enums/edge-kind.js";
import { LockfileFormat } from "../enums/lockfile-format.js";
import { parseBunLockfile } from "./bun.js";
import { detectLockfile } from "./detect.js";
import { parseNpmLockfile } from "./npm.js";
import { parsePnpmLockfile } from "./pnpm.js";

export type LockfileParseOptions = {
	/**
	 * Which workspace member's dependencies become the roots, as a POSIX path relative to the
	 * lockfile: `"packages/core"`, or `"."` for the project beside it. Without it, every workspace
	 * member contributes.
	 *
	 * Set it when a package.json found the lockfile by walking up, because the file then pins the
	 * whole repository.
	 */
	readonly importer?: string | undefined;
};

/** Throws `LockfileError`. Call it inside an `Effect.try`. */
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
