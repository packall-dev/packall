import * as Result from "effect/Result";

import type { PlatformFilter } from "@packall/core";
import { connectTimeoutFor } from "@packall/core";
import { definePlugin, InputError, redactCredentials } from "@packall/host/cli";
import { Setting } from "@packall/plugin";
import { PypiEcosystem } from "../ecosystem.js";
import { LockfileFormat } from "../enums/lockfile-format.js";
import { pypiPlugin as engine } from "../plugin/plugin.js";
import type { PythonTarget } from "../python.js";
import {
	MAX_PYTHON_RANGE_SERIES,
	parsePythonTargets,
	PYTHON_VERSIONS,
	pythonFallbackWarnings,
	pythonTargetsAdmitted,
} from "../python.js";
import { indexUrlProblem } from "../registry.js";
import type { PypiFileOptions } from "../settings.js";
import { fileOptionsOf } from "../settings.js";
import { isWheelPlatformTag } from "../wheel-tags.js";

const { id } = PypiEcosystem;

const pypiDescriptors = {
	// Repeatable, with commas or whitespace between values, as `--platform` is.
	python: {
		name: "python",
		metavar: "LIST",
		description: `Interpreters to resolve for, each on its own: 3.12 · 3.11,3.12 · 3.10-3.13 (up to ${MAX_PYTHON_RANGE_SERIES} series per range) · cp312 (CPython only) · all (default: ${PYTHON_VERSIONS.at(-1)} to ${PYTHON_VERSIONS[0]}, less those a spec's compiled wheels do not serve)`,
		group: Setting.Group.Selection,
		type: { _tag: "TextList" },
		ecosystem: id,
	},
	sdist: {
		name: "sdist",
		description:
			"Bundle a release's sdist where none of its wheels installs, with a warning naming what pip needs to build it. Enabled by default. Disable it to fail when no wheel installs",
		group: Setting.Group.Selection,
		type: { _tag: "Boolean", default: true },
		ecosystem: id,
	},
} as const;

const pythonNote = (
	values: ReadonlyArray<string>,
	targets: ReadonlyArray<PythonTarget>,
	requiresPython: string | undefined,
	flag: string,
): string => {
	if (values.length > 0) return `python: ${targets.map((target) => target.asked).join(", ")}`;
	const admitted = pythonTargetsAdmitted(requiresPython)?.map((target) => target.version);
	const narrowed = admitted !== undefined && admitted.length > 0;
	const series = narrowed ? admitted : PYTHON_VERSIONS;
	const from = narrowed ? ` from requires-python ${requiresPython}` : "";
	return `python: ${series.at(-1)}–${series[0]}${from}, less those a spec's compiled wheels do not serve (${flag} names them)`;
};

// The marker variables a platform decides.
const PLATFORM_MARKER_RE =
	/\b(?:sys_platform|platform_system|platform_machine|os_name|platform_release|platform_version)\b/;

/**
 * What a file said that the run cannot honour as asked: a `requires-python`
 * that admits none of the default interpreters, without `--python`, and each
 * constraint whose marker only a platform decides, without `--platform`.
 */
const fileWarnings = (
	options: PypiFileOptions,
	python: ReadonlyArray<string>,
	platforms: PlatformFilter,
): ReadonlyArray<string> => {
	const { requiresPython, constraints = [] } = options;
	return [
		...pythonFallbackWarnings(requiresPython, python.length > 0),
		...(platforms._tag === "All"
			? constraints.flatMap((constraint) =>
					PLATFORM_MARKER_RE.test(constraint)
						? `constraint ${constraint} applies only where --platform names the platforms its marker decides — not applied`
						: [],
				)
			: []),
	];
};

const refusalOf = (value: string): ReadonlyArray<string> => {
	const problem = indexUrlProblem(value);
	if (!problem) return [];
	// Listed without any credentials it holds, which the terminal must never show.
	const shown = redactCredentials(value);
	return problem === "credentials"
		? [`    ${shown}: credentials in an index URL are not supported yet`]
		: [`    ${shown}`];
};

/**
 * Reads PyPI's `--registry` values, and fails naming every one that is not an
 * index URL or that holds credentials, which are listed masked.
 */
const registryError = (values: readonly string[]) => {
	const invalid = values.flatMap(refusalOf);

	return invalid.length === 0
		? undefined
		: new InputError(
				`Unrecognised --registry value(s) for ${id}:\n${invalid.join("\n")}\n` +
					"  Expected the URL of a Simple API index.\n" +
					`  e.g. ${id}:https://pypi.example/simple/`,
			);
};

const pythonError = (values: readonly string[]) => {
	const read = parsePythonTargets(values);
	return Result.isSuccess(read)
		? undefined
		: new InputError(
				`Unrecognised --python value(s): ${read.failure.map(redactCredentials).join(", ")}\n` +
					`  Expected a Python version, a range of up to ${MAX_PYTHON_RANGE_SERIES} series, a CPython tag, or all.\n` +
					"  e.g. 3.12 · 3.11,3.12 · 3.10-3.13 · cp312 · all",
			);
};

const unaskedWarning = (index: string, first: string): string =>
	`--registry ${id}:${redactCredentials(index)} is never asked: ${redactCredentials(first)} is ahead of it. ` +
	"Pass --registry-fallback to ask it for a package the first does not know.";

export const pypiPlugin = definePlugin({
	id,
	descriptors: pypiDescriptors,
	help: {
		name: "PyPI",
		command: "pypib",
		specs: ["requests==2.32.3", "numpy==2.2.6"],
		package: "requests==2.32.3",
		manifest: "pyproject.toml",
		textFormat: "requirements.txt",
		lockfileFormats: Object.values(LockfileFormat),
		prod: "skip development dependency groups",
		platformTag: "manylinux_2_28_x86_64",
		keepEnvironment:
			"name the interpreters with --python to keep one, or the platforms with --platform to settle a marker on the platform",
		narrowEnvironments: "name fewer interpreters with --python",
	},
	readsPlatform: isWheelPlatformTag,
	plugin: engine,
	listErrors: { indexes: registryError, python: pythonError },
	registrySetting: "indexes",
	verboseReceiptNotice: "PyPI support is experimental.",
	preflightTimeoutMs: connectTimeoutFor,
	describe: ({ settings, harness }, files, flag) => {
		const [first, ...rest] = settings.indexes;
		const file = fileOptionsOf(files);
		const targets = settings.python ?? [];
		const python = targets.map((target) => target.asked);
		return {
			warnings: [
				...(first === undefined || harness.registryFallback
					? []
					: rest.map((index) => unaskedWarning(index, first))),
				...fileWarnings(file, python, harness.platforms),
			],
			notes: [pythonNote(python, targets, file.requiresPython, flag("python"))],
		};
	},
});
