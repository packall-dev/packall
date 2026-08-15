/**
 * Lockfile parsing — npm, pnpm and bun.
 *
 * `--file package.json` reads *ranges*, and a range resolves to whatever is
 * newest at the moment the command runs. That is the right answer for "bundle
 * me something installable" and the wrong one for "bundle exactly what CI
 * installed" — which is what a lockfile records and what this module reads.
 *
 * Three formats, one output shape. Each parser's real job is the same: turn a
 * manager-specific encoding of "package X at path P depends on Y" into a flat
 * graph keyed by `name@version`, with every edge already pointing at a concrete
 * version. Once that is done, nothing downstream has to know which manager
 * wrote the file.
 */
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
