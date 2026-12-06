import * as Option from "effect/Option";
import { parse as parseToml } from "smol-toml";

import type { InputFileOptions, InputFileResult, LockedTree } from "@packall/core";
import {
	InputFileKind,
	InvalidInputFileError,
	isRecord,
	UnrecognizedInputFileError,
} from "@packall/core";
import { parsePylock } from "./lockfile/pylock.js";
import { parseUvLock } from "./lockfile/uv.js";
import type { PypiEdgeMetadata } from "./metadata/core-metadata.js";
import { normalizeName } from "./names.js";
import { parseRequirement } from "./requirement.js";
import { decodePyproject } from "./schemas/locks.js";

/** How PyPI reads an input file. */
export type PypiInputFileOptions = InputFileOptions & {
	/** Whether a lock's development groups are bundled. */
	readonly includeDev: boolean;
};

/** A file name that says its content is TOML, so a parse failure is the file's fault. */
const TOML_NAME_RE = /(?:\.toml|\.lock)$/i;

const readToml = (filePath: string, content: string): Record<string, unknown> | undefined => {
	try {
		return parseToml(content);
	} catch (error) {
		if (!TOML_NAME_RE.test(filePath)) return undefined;
		throw new InvalidInputFileError(
			filePath,
			`not valid TOML — ${error instanceof Error ? error.message : String(error)}`,
			{
				cause: error,
			},
		);
	}
};

/**
 * Parses the content of an input file: a `pylock.toml`, a `uv.lock`, or a
 * `pyproject.toml`, which is read only for the lock that pins it.
 *
 * Throws `UnrecognizedInputFileError` for content that is none of them.
 * Throws `InvalidInputFileError` for an empty file, for a `.toml` or `.lock`
 * file that is not TOML, and for a `poetry.lock` or a `pdm.lock`. Throws
 * `LockfileError` for a lock that cannot be read.
 */
export const parseInputFile = (
	filePath: string,
	content: string,
	options: PypiInputFileOptions,
): InputFileResult<PypiEdgeMetadata> => {
	if (content.trim().length === 0) throw new InvalidInputFileError(filePath, "file is empty");

	const document = readToml(filePath, content);
	if (document === undefined) throw new UnrecognizedInputFileError(filePath);

	if (Object.hasOwn(document, "lock-version")) {
		return fromLockfile(parsePylock(filePath, document));
	}
	if (typeof document["version"] === "number" && Array.isArray(document["package"])) {
		return fromLockfile(
			parseUvLock(filePath, document, {
				importer: options.importer,
				includeDev: options.includeDev,
			}),
		);
	}

	const metadata = document["metadata"];
	if (isRecord(metadata) && Array.isArray(document["package"])) {
		const tool = Object.hasOwn(metadata, "lock_version") ? "pdm.lock" : "poetry.lock";
		throw new InvalidInputFileError(
			filePath,
			`a ${tool} — it is not read yet. Pass a pylock.toml or a uv.lock instead.`,
		);
	}

	if (
		["project", "build-system", "tool", "dependency-groups"].some((key) =>
			Object.hasOwn(document, key),
		)
	) {
		return fromPyproject(document);
	}

	throw new UnrecognizedInputFileError(filePath);
};

const fromLockfile = (
	lockfile: LockedTree<PypiEdgeMetadata>,
): InputFileResult<PypiEdgeMetadata> => ({
	kind: InputFileKind.Lockfile,
	specs: lockfile.roots.map((root) => ({
		name: root.name,
		selector: { _tag: "Exact", version: root.version },
		raw: `${root.name}==${root.version}`,
	})),
	warnings: lockfile.warnings,
	lockfile,
});

/**
 * A `pyproject.toml` names no specs until its ranges are read, so it bundles
 * only through a lock. `required` holds the names of `[project].dependencies`
 * that every lock of the project pins from an index: those without a marker,
 * a direct reference or a uv source of their own.
 */
const fromPyproject = (document: Record<string, unknown>): InputFileResult<PypiEdgeMetadata> => {
	const pyproject = Option.getOrUndefined(decodePyproject(document));
	const sources = new Set(Object.keys(pyproject?.tool?.uv?.sources ?? {}).map(normalizeName));
	const required = (pyproject?.project?.dependencies ?? []).flatMap((line) => {
		const requirement = parseRequirement(line);
		if (requirement === undefined) return [];
		const { name, marker, url } = requirement;
		return marker !== undefined || url !== undefined || sources.has(name) ? [] : name;
	});
	return { kind: InputFileKind.PackageJson, specs: [], warnings: [], required };
};
