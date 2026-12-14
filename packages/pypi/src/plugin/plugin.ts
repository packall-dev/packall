import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import type { StandardSchemaV1 } from "effect/StandardSchema";

import { strictTls } from "@packall/core";
import { Plugin, Setting, Transport } from "@packall/plugin";
import manifest from "../../package.json" with { type: "json" };
import { PypiEcosystem } from "../ecosystem.js";
import type { PythonTarget } from "../python.js";
import { parsePythonTargets, PYTHON_VERSIONS } from "../python.js";
import { make, normalizeIndex } from "../registry.js";

const indexUrlSchema: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "@packall/pypi",
		validate: (value) => {
			if (typeof value !== "string" || !URL.canParse(value)) {
				return {
					issues: [{ message: "Expected an http or https Simple API index URL" }],
				};
			}
			const url = new URL(value);
			if (url.protocol !== "http:" && url.protocol !== "https:") {
				return {
					issues: [{ message: "Expected an http or https Simple API index URL" }],
				};
			}
			if (url.username !== "" || url.password !== "") {
				return {
					issues: [{ message: "Credentials in an index URL are not supported" }],
				};
			}
			return { value: normalizeIndex(value) };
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
			"Simple API index URLs to ask in order; defaults to https://pypi.org/simple/",
		),
	),
	python: Setting.Array(Setting.String).pipe(
		Setting.withSchema(pythonTargetsSchema),
		Setting.withDescription(
			`Interpreters to resolve for, each on its own: 3.12 · 3.11,3.12 · 3.10-3.13 · cp312 (CPython only) · all (default: ${PYTHON_VERSIONS.at(-1)} to ${PYTHON_VERSIONS[0]}, less those a spec's compiled wheels do not serve)`,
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
	id: PypiEcosystem.id,
	version: manifest.version,
	description: "Bundle Python packages from PyPI Simple API indexes",
	documentation: manifest.documentation,
	examples: ["requests==2.32.3", "numpy==2.2.6"],
	harness: ["prod", "platforms", "requestTimeoutMs", "retries", "registryFallback"],
	settings: pypiSettings,
	rules: ({ harness, settings }) =>
		new PypiEcosystem({
			python:
				settings.python !== undefined && settings.python.length > 0
					? settings.python
					: undefined,
			platforms: harness.platforms,
			dev: !harness.prod,
			sdist: settings.sdist,
		}),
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
