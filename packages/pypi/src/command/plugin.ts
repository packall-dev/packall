import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import {
	definePlugin,
	FlagGroup,
	InputError,
	redactCredentials,
	USER_AGENT,
} from "@packall/cli-core";
import type { PlatformFilter } from "@packall/core";
import { connectTimeoutFor, strictTls } from "@packall/core";
import { Transport } from "@packall/plugin";
import { PypiEcosystem } from "../ecosystem.js";
import { LockfileFormat } from "../enums/lockfile-format.js";
import type { PythonTarget } from "../python.js";
import { parsePythonTargets, PYTHON_VERSIONS, pythonTargetsAdmitted } from "../python.js";
import { layer, normalizeIndex } from "../registry.js";
import type { PypiFileOptions } from "../settings.js";
import { PypiFileSettings } from "../settings.js";
import { isWheelPlatformTag } from "../wheel-tags.js";

const { id } = PypiEcosystem;

const pypiDescriptors = {
	// Repeatable, with commas or whitespace between values, as `--platform` is.
	python: {
		name: "python",
		metavar: "LIST",
		description: `Interpreters to resolve for, each on its own: 3.12 · 3.11,3.12 · 3.10-3.13 · cp312 (CPython only) · all (default: ${PYTHON_VERSIONS.at(-1)} to ${PYTHON_VERSIONS[0]}, less those a spec's compiled wheels do not serve)`,
		group: FlagGroup.Selection,
		type: { _tag: "TextList" },
		ecosystem: id,
	},
	sdist: {
		name: "sdist",
		description:
			"Bundle a release's sdist where none of its wheels installs, with a warning naming what pip needs to build it. On by default; --no-sdist fails instead",
		group: FlagGroup.Selection,
		type: { _tag: "Boolean", default: true },
		ecosystem: id,
	},
} as const;

/** Reads `--python`, failing naming each value that names no interpreter. */
const parsePython = (
	values: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<PythonTarget>, InputError> => {
	const read = parsePythonTargets(values);
	return Result.isSuccess(read)
		? Effect.succeed(read.success)
		: Effect.fail(
				new InputError(
					`Unrecognised --python value(s): ${read.failure.join(", ")}\n` +
						"  Expected a Python version, a range of them, a CPython tag, or all.\n" +
						"  e.g. 3.12 · 3.11,3.12 · 3.10-3.13 · cp312 · all",
				),
			);
};

/**
 * What `--file`, and then the lockfile that pins it, said that changes how PyPI
 * resolves the run, where PyPI read them. Each option is the first one says.
 */
const fileOptionsOf = (fileSettings: ReadonlyArray<unknown> = []): PypiFileOptions => {
	const said = fileSettings.flatMap((settings) =>
		settings instanceof PypiFileSettings ? settings.options : [],
	);
	return {
		requiresPython: said.find((options) => options.requiresPython !== undefined)
			?.requiresPython,
		constraints: said.find((options) => options.constraints !== undefined)?.constraints,
		hashes: said.find((options) => options.hashes !== undefined)?.hashes,
	};
};

const pythonNote = (
	values: ReadonlyArray<string>,
	targets: ReadonlyArray<PythonTarget>,
	requiresPython: string | undefined,
): string => {
	if (values.length > 0) return `python: ${targets.map((target) => target.asked).join(", ")}`;
	const admitted = pythonTargetsAdmitted(requiresPython)?.map((target) => target.version);
	const narrowed = admitted !== undefined && admitted.length > 0;
	const series = narrowed ? admitted : PYTHON_VERSIONS;
	const from = narrowed ? ` from requires-python ${requiresPython}` : "";
	return `python: ${series.at(-1)}–${series[0]}${from}, less those a spec's compiled wheels do not serve (--python names them)`;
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
	const none = python.length === 0 && pythonTargetsAdmitted(requiresPython)?.length === 0;
	return [
		...(none
			? [
					`requires-python ${requiresPython} admits none of Python ${PYTHON_VERSIONS.at(-1)}–${PYTHON_VERSIONS[0]}, so the run resolves for all of them. Pass --python to name the interpreters.`,
				]
			: []),
		...(platforms._tag === "All"
			? constraints.flatMap((constraint) =>
					PLATFORM_MARKER_RE.test(constraint)
						? `constraint ${constraint} applies only where --platform names the platforms its marker decides — not applied`
						: [],
				)
			: []),
	];
};

const isIndexUrl = (value: string): boolean =>
	URL.canParse(value) && ["http:", "https:"].includes(new URL(value).protocol);

/** How `value` is listed among the refused ones, or nothing for an index URL the backend can ask. */
const refusalOf = (value: string): ReadonlyArray<string> => {
	// Listed without any credentials it holds, which the terminal must never show.
	const shown = redactCredentials(value);
	if (!isIndexUrl(value)) return [`    ${shown}`];
	const url = new URL(value);
	return url.username === "" && url.password === ""
		? []
		: [`    ${shown}: credentials in an index URL are not supported yet`];
};

/**
 * Reads PyPI's `--registry` values, and fails naming every one that is not an
 * index URL or that holds credentials, which are listed masked.
 */
const parseIndexes = (
	values: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<string>, InputError> => {
	const invalid = values.flatMap(refusalOf);

	return invalid.length === 0
		? Effect.succeed(values.map(normalizeIndex))
		: Effect.fail(
				new InputError(
					`Unrecognised --registry value(s) for ${id}:\n${invalid.join("\n")}\n` +
						"  Expected the URL of a Simple API index.\n" +
						`  e.g. ${id}:https://pypi.example/simple/`,
				),
			);
};

const unaskedWarning = (index: string, first: string): string =>
	`--registry ${id}:${redactCredentials(index)} is never asked: ${redactCredentials(first)} is ahead of it. ` +
	"Pass --registry-fallback to ask it for a package the first does not know.";

/**
 * PyPI, as a command takes it: the rules of `PypiEcosystem`, the Simple API
 * backend `layer` builds, and what a command's help says about PyPI.
 *
 * Its `--registry` values are the indexes to ask: the first, and the ones after
 * it only with `--registry-fallback`. `https://pypi.org/simple/` without any.
 * `--python` names the interpreters a bundle installs into. Without it, a spec
 * installs into every one of `PYTHON_VERSIONS` its compiled wheels serve, as
 * `PypiEcosystem` narrows them. `--platform` names the platforms, which it also
 * takes as wheel platform tags. `--no-sdist` fails a run that would bundle an
 * sdist where no wheel installs. The host supplies `Transport`, which opens the
 * connection, and `Digest`, which checks a sidecar or an sdist against the digest
 * the index gives for it, where it gives one, before it is read.
 */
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
	ecosystem: ({ config, flags, platforms, fileSettings }) =>
		new PypiEcosystem({
			...fileOptionsOf(fileSettings),
			// No `--python` leaves `python` absent, which is what lets the ecosystem
			// narrow the interpreters for each spec. A value that names no
			// interpreter is refused when the backend is built, which a run that
			// bundles from PyPI always does first.
			python:
				flags.python.length === 0
					? undefined
					: Result.getOrElse(parsePythonTargets(flags.python), () => undefined),
			platforms,
			dev: !config.prod,
			sdist: flags.sdist,
		}),
	preflightTimeoutMs: connectTimeoutFor,
	backend: ({ config, flags, registries, fileSettings, platforms }) =>
		Effect.gen(function* () {
			const python = yield* parsePython(flags.python);
			const indexes = yield* parseIndexes(registries);
			const [first, ...rest] = indexes;
			const transport = yield* Transport;
			const digest = yield* Digest.Digest;

			const fileOptions = fileOptionsOf(fileSettings);
			return {
				warnings: [
					...(first === undefined || config.registryFallback
						? []
						: rest.map((index) => unaskedWarning(index, first))),
					...fileWarnings(fileOptions, flags.python, platforms),
				],
				notes: [pythonNote(flags.python, python, fileOptions.requiresPython)],
				layer: layer({
					indexes,
					requestTimeoutMs: config.timeout,
					retries: config.retries,
					headers: { "user-agent": USER_AGENT },
					skipPreflight: !transport.canProbeRoot,
					transportFailureVisibility: transport.failureVisibility,
				}).pipe(
					Layer.provide(
						transport.layerFor({ requestTimeoutMs: config.timeout, tls: strictTls }),
					),
					Layer.provide(Layer.succeed(Digest.Digest)(digest)),
				),
			};
		}),
});
