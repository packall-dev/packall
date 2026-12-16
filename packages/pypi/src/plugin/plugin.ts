import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import type { StandardSchemaV1 } from "effect/StandardSchema";

import type { LockedTree } from "@packall/core";
import { strictTls } from "@packall/core";
import { Plugin, Setting, Transport } from "@packall/plugin";
import manifest from "../../package.json" with { type: "json" };
import { PypiEcosystem } from "../ecosystem.js";
import { LockfileFormat } from "../enums/lockfile-format.js";
import { REQUIREMENTS_FORMAT } from "../input-file.js";
import type { PythonTarget } from "../python.js";
import {
	MAX_PYTHON_RANGE_SERIES,
	parsePythonTargets,
	PYTHON_VERSIONS,
	pythonFallbackWarnings,
} from "../python.js";
import { DEFAULT_INDEX, indexUrlProblem, make, normalizeIndex } from "../registry.js";
import { fileOptionsOf, PypiFileSettings } from "../settings.js";

function lockSettings(lockfile: LockedTree | undefined) {
	if (!lockfile) return;
	const settings = "settings" in lockfile ? lockfile.settings : undefined;
	if (settings !== undefined && !(settings instanceof PypiFileSettings))
		throw new TypeError("Unrecognized PyPI lock settings");
	if (lockfile.format === REQUIREMENTS_FORMAT && !settings?.options.hashes?.size)
		throw new TypeError("Missing hashes for locked requirements");
	return settings;
}

function selectLock(
	lockfile: LockedTree,
	file: PypiFileSettings | undefined,
	prod: boolean,
	explicitPython: boolean,
): Plugin.LockSelection {
	const tree = prod && lockfile.format === LockfileFormat.Uv ? file?.productionLock() : lockfile;
	if (!tree) throw new TypeError("Missing production selection for uv.lock");
	return { tree, warnings: pythonFallbackWarnings(file?.options.requiresPython, explicitPython) };
}

const indexUrlSchema: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "@packall/pypi",
		validate: (value) => {
			if (typeof value === "string") {
				const problem = indexUrlProblem(value);
				if (!problem) return { value: normalizeIndex(value) };
				if (problem === "credentials")
					return {
						issues: [{ message: "Credentials in an index URL are not supported" }],
					};
			}
			return { issues: [{ message: "Expected an http or https Simple API index URL" }] };
		},
	},
};

const pythonTargetsSchema: StandardSchemaV1<ReadonlyArray<string>, ReadonlyArray<PythonTarget>> = {
	"~standard": {
		version: 1,
		vendor: "@packall/pypi",
		validate: (value) => {
			if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
				return { issues: [{ message: "Expected a list of Python targets" }] };
			}
			if (value.length === 0) return { value: [] };
			if (value.some((entry) => entry.replaceAll(/[,\s]+/g, "") === "")) {
				return {
					issues: [{ message: "Expected a Python version, range, CPython tag, or all" }],
				};
			}
			const parsed = parsePythonTargets(value);
			return Result.isSuccess(parsed)
				? { value: parsed.success }
				: {
						issues: [
							{
								message: `Unrecognised Python target(s): ${parsed.failure.join(", ")}`,
							},
						],
					};
		},
	},
};

/**
 * Scoped settings for the PyPI engine plugin. Spread into another plugin's
 * settings to reuse or override individual fields.
 * @since next
 */
export const pypiSettings = {
	indexes: Setting.Array(Setting.String.pipe(Setting.withSchema(indexUrlSchema))).pipe(
		Setting.withDefault([]),
		Setting.withDescription(
			`An empty list uses ${DEFAULT_INDEX}. Only the first Simple API index is queried unless you enable harness.registryFallback. With fallback enabled, the next index is queried only when the project is missing.`,
		),
	),
	python: Setting.Array(Setting.String).pipe(
		Setting.withSchema(pythonTargetsSchema),
		Setting.withDescription(
			`Resolve each interpreter separately. Use a version (3.12), list (3.11,3.12), range (3.10-3.13, up to ${MAX_PYTHON_RANGE_SERIES} series), CPython tag (cp312) or all (${PYTHON_VERSIONS.at(-1)} to ${PYTHON_VERSIONS[0]}).`,
		),
	),
	sdist: Setting.Boolean.pipe(
		Setting.withDefault(true),
		Setting.withDescription(
			"Bundle a release's sdist where none of its wheels installs, with a warning naming what pip needs to build it",
		),
	),
} satisfies Setting.Fields;

/**
 * PyPI as a browser-safe `@packall/plugin` engine plugin.
 *
 * Requires `Transport`, `Digest` and `Scope` from the host when opening an
 * index.
 * @since next
 */
export const pypiPlugin = Plugin.make({
	display: Plugin.parseDisplay(manifest.packall.display),
	id: PypiEcosystem.id,
	version: manifest.version,
	description: "Bundle Python packages from PyPI Simple API indexes",
	documentation: manifest.documentation,
	examples: ["requests==2.32.3", "numpy==2.2.6"],
	harness: ["prod", "platforms", "requestTimeoutMs", "retries", "registryFallback"],
	settings: pypiSettings,
	rules: ({ harness, settings, lockfile, fileSettings }) => {
		const file = lockSettings(lockfile);
		const python = settings.python?.length ? settings.python : undefined;
		const rules = new PypiEcosystem({
			...fileOptionsOf([...(fileSettings ?? []), file]),
			python,
			platforms: harness.platforms,
			dev: !harness.prod,
			sdist: settings.sdist,
		});
		return lockfile
			? Object.assign(rules, {
					lockSelection: selectLock(lockfile, file, harness.prod, python !== undefined),
				})
			: rules;
	},
	registry: ({ harness, settings }) =>
		Effect.gen(function* () {
			const transport = yield* Transport;
			const built = yield* Layer.build(
				transport.layerFor({
					requestTimeoutMs: harness.requestTimeoutMs,
					tls: strictTls,
				}),
			);
			const client = Context.get(built, HttpClient.HttpClient);
			return yield* make({
				indexes: settings.indexes,
				requestTimeoutMs: harness.requestTimeoutMs,
				retries: harness.retries,
				skipPreflight: !transport.canProbeRoot,
				transportFailureVisibility: transport.failureVisibility,
			}).pipe(Effect.provideService(HttpClient.HttpClient, client));
		}),
});
