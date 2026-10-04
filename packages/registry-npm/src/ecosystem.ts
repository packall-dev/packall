import * as Result from "effect/Result";
import semver from "semver";

import type {
	InputFileOptions,
	InputFileResult,
	LockfileError,
	LockfileName,
	PackageSpec,
	Selector,
	UnrecognizedInputFileError,
} from "@packall/core";
import { Ecosystem, InvalidInputFileError, InvalidSpecError } from "@packall/core";
import { parseInputFile } from "./input-file.js";
import { describeError } from "./lockfile/json.js";
import { formatByLockfileName } from "./lockfile/names.js";

const MAX_NAME_LENGTH = 214;

// The registry accepts URL-safe characters plus `-`, `.` and `_`.
const SEGMENT_RE = /^[a-z0-9\-._~]+$/;

const DIST_TAG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

/**
 * Validates an npm package name against the rules the registry actually
 * enforces. Returns `null` when valid, or the reason it is not.
 */
export const validatePackageName = (name: string): string | null => {
	if (name.length === 0) return "name is empty";
	if (name.length > MAX_NAME_LENGTH) {
		return `name is longer than ${MAX_NAME_LENGTH} characters`;
	}
	if (name.trim() !== name) return "name has leading or trailing whitespace";
	if (name.startsWith(".")) return "name cannot start with a period";
	if (name.startsWith("_")) return "name cannot start with an underscore";
	if (name !== name.toLowerCase()) return "name cannot contain capital letters";

	if (name.startsWith("@")) return validateScopedName(name);
	if (name.includes("/")) return "unscoped name cannot contain '/'";
	if (!SEGMENT_RE.test(name)) return "name contains illegal characters";
	return null;
};

/** The rules for `@scope/name`, past the ones every name shares. */
const validateScopedName = (name: string): string | null => {
	const slash = name.indexOf("/");
	if (slash === -1) return "scoped name is missing the '/name' part";
	const scope = name.slice(1, slash);
	const rest = name.slice(slash + 1);
	if (scope.length === 0) return "scope is empty";
	if (rest.length === 0) return "name after the scope is empty";
	if (rest.includes("/")) return "name contains more than one '/'";
	if (!SEGMENT_RE.test(scope)) return `scope "${scope}" contains illegal characters`;
	if (!SEGMENT_RE.test(rest)) return `name "${rest}" contains illegal characters`;
	return null;
};

/**
 * Parses a single npm spec, written without a prefix.
 *
 * Splitting on `@` is the fiddly part: a scoped name *starts* with `@`, so we
 * look for the last `@` that is not at index 0.
 */
const parseSpec = (raw: string): Result.Result<PackageSpec, InvalidSpecError> => {
	const input = raw.trim();
	if (input.length === 0) return Result.fail(new InvalidSpecError(raw, "spec is empty"));

	const at = input.lastIndexOf("@");
	const hasSelector = at > 0;
	const name = hasSelector ? input.slice(0, at) : input;
	const selectorText = hasSelector ? input.slice(at + 1) : "";

	const nameProblem = validatePackageName(name);
	if (nameProblem !== null) return Result.fail(new InvalidSpecError(raw, nameProblem));

	if (!hasSelector || selectorText.length === 0) {
		return Result.succeed({ name, selector: { _tag: "Tag", tag: "latest" }, raw });
	}

	return Result.map(parseSelector(raw, selectorText), (selector) => ({
		name,
		selector,
		raw,
	}));
};

/** Classifies the part after the `@` as an exact version, a range, or a dist-tag. */
const parseSelector = (raw: string, text: string): Result.Result<Selector, InvalidSpecError> => {
	// `semver.valid` only accepts a complete `x.y.z`, which is exactly the
	// "pin me to this one version" case.
	const exact = semver.valid(text, { loose: false });
	if (exact !== null) return Result.succeed({ _tag: "Exact", version: exact });

	if (semver.validRange(text, { loose: false }) !== null) {
		return Result.succeed({ _tag: "Range", range: text });
	}

	// Anything left has to be a dist-tag. Tags may not look like versions and
	// may not contain characters that would break a registry URL.
	if (!DIST_TAG_RE.test(text)) {
		return Result.fail(
			new InvalidSpecError(
				raw,
				`"${text}" is not a valid version, semver range, or dist-tag`,
			),
		);
	}
	return Result.succeed({ _tag: "Tag", tag: text });
};

type InputFileError = InvalidInputFileError | UnrecognizedInputFileError | LockfileError;

/** Whether a reader threw one of the failures it documents, which already names the file. */
const isInputFileError = (error: unknown): error is InputFileError =>
	error instanceof Error &&
	"_tag" in error &&
	(error._tag === "InvalidInputFileError" ||
		error._tag === "UnrecognizedInputFileError" ||
		error._tag === "LockfileError");

/**
 * npm's rules for specs and input files, for composing into a router with
 * `makeEcosystems`.
 *
 * Its `parseSpec` also parses a single npm spec on its own:
 * `new NpmEcosystem().parseSpec("react@18.2.0")`.
 */
export class NpmEcosystem extends Ecosystem {
	readonly id = "npm";

	readonly lockfiles: ReadonlyArray<LockfileName> = Object.entries(formatByLockfileName).map(
		([name, format]) => ({ name, format }),
	);

	parseSpec(text: string): Result.Result<PackageSpec, InvalidSpecError> {
		return parseSpec(text);
	}

	formatPackage(name: string, version: string): string {
		return `${name}@${version}`;
	}

	/**
	 * Reads a package.json, or a lockfile written by npm, pnpm or bun. The
	 * lockfile is recognised first, because a package-lock.json would also read
	 * as a package.json.
	 */
	readInputFile(
		filePath: string,
		content: string,
		options: InputFileOptions,
	): Result.Result<InputFileResult, InputFileError> {
		return Result.try({
			try: () => parseInputFile(filePath, content, options),
			catch: (error) =>
				isInputFileError(error)
					? error
					: new InvalidInputFileError(filePath, describeError(error), { cause: error }),
		});
	}
}
