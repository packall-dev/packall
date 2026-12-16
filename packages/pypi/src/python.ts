import * as Result from "effect/Result";

import type { MarkerEnvironment } from "./marker.js";
import { admitsSeries, compareVersions, parseSpecifier } from "./versions.js";

export type PythonTarget = {
	/** As it was asked for, and as a bundle's manifest records it: `3.12`, `cp312`. */
	readonly asked: string;
	/** The release series, which every patch release of it shares: `3.12`. */
	readonly version: string;
	/** Whether only CPython is meant, as a `cp` tag says. Otherwise any implementation is. */
	readonly cpython: boolean;
};

/**
 * Every Python series a bundle installs into when `--python` is not given,
 * newest first, from 3.8 to 3.15, each for any implementation. An older one
 * is asked for by name.
 */
export const PYTHON_VERSIONS: ReadonlyArray<string> = [
	"3.15",
	"3.14",
	"3.13",
	"3.12",
	"3.11",
	"3.10",
	"3.9",
	"3.8",
];

const SERIES_RE = /^(\d+)\.(\d+)$/;
const RANGE_RE = /^(\d+)\.(\d+)-(\d+)\.(\d+)$/;
const TAG_RE = /^cp(\d)(\d+)$/i;

/**
 * Maximum number of minor release series one `--python` range may expand to.
 * Python releases one minor series per year, so 50 series covers every Python
 * 3.x release for decades while bounding memory from untrusted range input.
 */
export const MAX_PYTHON_RANGE_SERIES = 50;

const series = (major: string, minor: string): string => `${Number(major)}.${Number(minor)}`;

const target = (asked: string, version: string, cpython = false): PythonTarget => ({
	asked,
	version,
	cpython,
});

/**
 * The series a range `3.10-3.13` names, newest first, or `undefined` for one
 * that names none or spans more than `MAX_PYTHON_RANGE_SERIES` release series.
 */
const rangeOf = (value: string): ReadonlyArray<PythonTarget> | undefined => {
	const [, fromMajor = "", fromMinor = "", toMajor = "", toMinor = ""] =
		RANGE_RE.exec(value) ?? [];
	const [major, low, high] = [Number(fromMajor), Number(fromMinor), Number(toMinor)];
	if (
		fromMajor === "" ||
		!Number.isSafeInteger(major) ||
		major !== Number(toMajor) ||
		!Number.isSafeInteger(low) ||
		!Number.isSafeInteger(high) ||
		low > high ||
		high - low + 1 > MAX_PYTHON_RANGE_SERIES
	) {
		return undefined;
	}
	return Array.from({ length: high - low + 1 }, (_, index) => {
		const version = series(fromMajor, String(high - index));
		return target(version, version);
	});
};

const targetsOf = (value: string): ReadonlyArray<PythonTarget> | undefined => {
	if (value.toLowerCase() === "all") {
		return PYTHON_VERSIONS.map((version) => target(version, version));
	}
	const [, major = "", minor = ""] = SERIES_RE.exec(value) ?? [];
	if (major !== "") return [target(value, series(major, minor))];
	const [, tagMajor = "", tagMinor = ""] = TAG_RE.exec(value) ?? [];
	if (tagMajor !== "") return [target(value.toLowerCase(), series(tagMajor, tagMinor), true)];
	return rangeOf(value);
};

/**
 * Reads `--python`: `3.12`, `3.11,3.12`, `3.11-3.13`, `cp312` or `all`, given
 * as one value or several, with commas or whitespace between, as `--platform`
 * is. A `cp` tag means CPython alone, and a version any implementation. A
 * range may span at most 50 release series. The targets are newest first, each
 * series once, where a `cp` tag gives way to the plain version of the same
 * series. None given is every one of `PYTHON_VERSIONS`.
 *
 * Fails with the pieces that name no interpreter.
 */
export const parsePythonTargets = (
	values: ReadonlyArray<string>,
): Result.Result<ReadonlyArray<PythonTarget>, ReadonlyArray<string>> => {
	const targets = new Map<string, PythonTarget>();
	const invalid: Array<string> = [];
	const pieces = values.flatMap((value) => value.split(/[,\s]+/)).filter((piece) => piece !== "");
	for (const piece of pieces.length === 0 ? ["all"] : pieces) {
		const read = targetsOf(piece);
		if (read === undefined) invalid.push(piece);
		for (const each of read ?? []) {
			const known = targets.get(each.version);
			if (known === undefined || (known.cpython && !each.cpython))
				targets.set(each.version, each);
		}
	}
	if (invalid.length > 0) return Result.fail(invalid);
	return Result.succeed(
		[...targets.values()].toSorted((a, b) => compareVersions(b.version, a.version)),
	);
};

/** What a run calls an environment with this interpreter: `Python 3.12`, `CPython 3.12`. */
export const environmentName = (python: PythonTarget): string =>
	`${python.cpython ? "CPython" : "Python"} ${python.version}`;

/**
 * What markers know about an environment with this interpreter: its series,
 * and for CPython its implementation. Its patch release is not known, so
 * `python_full_version` is left to the environment, and so is every variable
 * a platform decides.
 */
export const markerEnvironmentOf = (python: PythonTarget): MarkerEnvironment => ({
	python_version: python.version,
	...(python.cpython
		? { implementation_name: "cpython", platform_python_implementation: "CPython" }
		: {}),
});

/**
 * The series of `PYTHON_VERSIONS` a project's `requires-python` admits, newest
 * first, none if it admits none of them, or `undefined` where it narrows
 * nothing: absent, unreadable, or admitting every series.
 */
export const pythonTargetsAdmitted = (
	requiresPython: string | undefined,
): ReadonlyArray<PythonTarget> | undefined => {
	const specifier =
		requiresPython === undefined || requiresPython.trim() === ""
			? undefined
			: parseSpecifier(requiresPython.replaceAll(/\s+/g, ""));
	if (specifier === undefined) return undefined;
	const admitted = PYTHON_VERSIONS.filter((version) => admitsSeries(specifier, version));
	return admitted.length === PYTHON_VERSIONS.length
		? undefined
		: admitted.map((version) => target(version, version));
};

/** The fallback when a file admits no supported interpreter and the caller named none. */
export const pythonFallbackWarnings = (
	requiresPython: string | undefined,
	explicit: boolean,
): ReadonlyArray<string> =>
	!explicit && pythonTargetsAdmitted(requiresPython)?.length === 0
		? [
				`requires-python ${requiresPython} admits none of Python ${PYTHON_VERSIONS.at(-1)}–${PYTHON_VERSIONS[0]}, so the run resolves for all of them. Pass --python to name the interpreters.`,
			]
		: [];
