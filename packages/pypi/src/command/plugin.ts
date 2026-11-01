import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { definePlugin, redactCredentials, Transport, USER_AGENT } from "@packall/cli-core";
import { connectTimeoutFor, strictTls } from "@packall/core";
import { PypiEcosystem } from "../ecosystem.js";
import { layer, normalizeIndex } from "../registry.js";

const { id } = PypiEcosystem;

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
): Effect.Effect<ReadonlyArray<string>, Error> => {
	const invalid = values.flatMap(refusalOf);

	return invalid.length === 0
		? Effect.succeed(values.map(normalizeIndex))
		: Effect.fail(
				new Error(
					`Unrecognised --registry value(s) for ${id}:\n${invalid.join("\n")}\n` +
						"  Expected the URL of a Simple API index.\n" +
						`  e.g. ${id}:https://pypi.example/simple/`,
				),
			);
};

/** Says that a `--registry` value can never be asked, and what would change that. */
const unaskedWarning = (index: string, first: string): string =>
	`--registry ${id}:${index} is never asked: ${first} is ahead of it. ` +
	"Pass --registry-fallback to ask it for a package the first does not know.";

/**
 * PyPI, as a command takes it: the rules of `PypiEcosystem`, the Simple API
 * backend `layer` builds, and what a command's help says about PyPI.
 *
 * Its `--registry` values are the indexes to ask: the first, and the ones after
 * it only with `--registry-fallback`. `https://pypi.org/simple/` without any.
 * The host supplies `Transport`, which opens the connection.
 */
export const pypiPlugin = definePlugin({
	id,
	descriptors: {},
	help: {
		name: "PyPI",
		specs: ["requests==2.32.3", "numpy==2.2.6"],
		package: "requests==2.32.3",
		manifest: "pyproject.toml",
		lockfileFormats: [],
		prod: "skip development dependency groups",
	},
	ecosystem: () => new PypiEcosystem(),
	preflightTimeoutMs: connectTimeoutFor,
	backend: ({ config, registries }) =>
		Effect.gen(function* () {
			const indexes = yield* parseIndexes(registries);
			const [first, ...rest] = indexes;
			const transport = yield* Transport;
			const crypto = yield* Crypto.Crypto;

			return {
				warnings:
					first === undefined || config.registryFallback
						? []
						: rest.map((index) => unaskedWarning(index, first)),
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
					Layer.provide(Layer.succeed(Crypto.Crypto)(crypto)),
				),
			};
		}),
});
