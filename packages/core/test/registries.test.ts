import { NodeCrypto } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";

import { plan } from "../src/bundle.js";
import { downloadAll } from "../src/download.js";
import { makeEcosystems, parseSpec as parseRouted } from "../src/ecosystem/ecosystems.js";
import { OutputError } from "../src/errors.js";
import { planInventories } from "../src/inventory.js";
import { defaultBundleOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import { layerRegistries, Registry } from "../src/registry.js";
import { FakeEcosystem } from "./fake-ecosystem.js";
import type { FakeRegistryOptions } from "./fake-registry.js";
import { makeFakeRegistry } from "./fake-registry.js";

const ecosystems = makeEcosystems(new FakeEcosystem("fake"), [new FakeEcosystem("other")]);

const parseSpec = (raw: string) => Result.getOrThrow(parseRouted(raw, ecosystems));

const options = { ...defaultBundleOptions, ecosystems, outDir: "out", toolVersion: "test" };

const backendOf = (service: Registry.Service) => Layer.succeed(Registry)(service);

/**
 * Two backends: `fake` publishes `app` 1.0.0 and `other` publishes `app`
 * 2.0.0, each at its own URL.
 */
const backends = (otherOptions: FakeRegistryOptions = {}) => {
	const fake = makeFakeRegistry(
		{ app: { "1.0.0": {} } },
		{ registryUrl: "https://fake.example/" },
	);
	const other = makeFakeRegistry(
		{ app: { "2.0.0": {} } },
		{ registryUrl: "https://other.example/", ...otherOptions },
	);
	return {
		fake: fake.log,
		other: other.log,
		layer: Layer.mergeAll(
			layerRegistries({ fake: backendOf(fake.service), other: backendOf(other.service) }),
			Progress.layerSilent,
		),
	};
};

describe("a run's registries", () => {
	it.effect("reports a fixed engine payload in the typed error channel", () =>
		Effect.gen(function* () {
			const { layer } = backends();
			const error = yield* downloadAll([], "out", {
				...options,
				plans: [
					{
						registration: "manager",
						requests: [],
						packages: [],
						groups: [],
						supportsManifestV2: false,
						payloads: [
							{
								id: "lock",
								filename: "lock",
								source: { path: "lock" },
								hashes: [],
								placement: { _tag: "Fixed", groupId: "workspace" },
							},
						],
					},
				],
			}).pipe(
				Effect.flip,
				Effect.provide(
					Layer.mergeAll(
						layer,
						FileSystem.layerNoop({}),
						Path.layer,
						NodeCrypto.layerDigest,
					),
				),
			);
			expect(error).toBeInstanceOf(OutputError);
		}),
	);

	it.effect("fetches each package from the backend of its own ecosystem", () =>
		Effect.gen(function* () {
			const { fake, other, layer } = backends();
			const resolution = yield* plan(
				[parseSpec("app@1.0.0"), parseSpec("other:app@2.0.0")],
				options,
			).pipe(Effect.provide(layer));
			yield* downloadAll(resolution.packages, "out", {
				concurrency: 1,
				verifyIntegrity: false,
				ecosystems,
				plans: planInventories(resolution, ecosystems),
			}).pipe(
				Effect.provide(
					Layer.mergeAll(
						layer,
						FileSystem.layerNoop({
							makeDirectory: () => Effect.void,
							writeFile: () => Effect.void,
						}),
						Path.layer,
						NodeCrypto.layerDigest,
					),
				),
			);

			expect.soft(fake.asked).toEqual(["https://fake.example/ app"]);
			expect.soft(other.asked).toEqual(["https://other.example/ app"]);
			expect.soft(fake.served).toEqual(["https://fake.example/ app@1.0.0"]);
			expect.soft(other.served).toEqual(["https://other.example/ app@2.0.0"]);
		}),
	);

	it.effect("stages one file name, served by two ecosystems at one version, at two paths", () =>
		Effect.gen(function* () {
			const serving = (registryUrl: string) =>
				backendOf(makeFakeRegistry({ app: { "1.0.0": {} } }, { registryUrl }).service);
			const layer = Layer.mergeAll(
				layerRegistries({
					fake: serving("https://fake.example/"),
					other: serving("https://other.example/"),
				}),
				Progress.layerSilent,
			);
			const written: Array<string> = [];
			const resolution = yield* plan(
				[parseSpec("app@1.0.0"), parseSpec("other:app@1.0.0")],
				options,
			).pipe(Effect.provide(layer));
			yield* downloadAll(resolution.packages, "out", {
				concurrency: 1,
				verifyIntegrity: false,
				ecosystems,
				plans: planInventories(resolution, ecosystems),
			}).pipe(
				Effect.provide(
					Layer.mergeAll(
						layer,
						FileSystem.layerNoop({
							makeDirectory: () => Effect.void,
							writeFile: (path) => Effect.sync(() => void written.push(path)),
						}),
						Path.layer,
						NodeCrypto.layerDigest,
					),
				),
			);

			expect(written.toSorted()).toEqual([
				"out/fake/app/app-1.0.0.tgz",
				"out/other/app/app-1.0.0.tgz",
			]);
		}),
	);

	it.effect.each<{ readonly specs: ReadonlyArray<string>; readonly succeeds: boolean }>([
		{ specs: ["app@1.0.0"], succeeds: true },
		{ specs: ["app@1.0.0", "other:app@2.0.0"], succeeds: false },
	])("checks only the backends $specs names", ({ specs, succeeds }) =>
		Effect.gen(function* () {
			const { layer } = backends({ preflightFails: true });
			const exit = yield* Effect.exit(
				plan(specs.map(parseSpec), options).pipe(Effect.provide(layer)),
			);

			expect(Exit.isSuccess(exit)).toBe(succeeds);
		}),
	);

	it.effect("dies naming an ecosystem the host built no backend for", () =>
		Effect.gen(function* () {
			const layer = Layer.mergeAll(layerRegistries<never, never>({}), Progress.layerSilent);
			const exit = yield* Effect.exit(
				plan([parseSpec("other:app@2.0.0")], options).pipe(Effect.provide(layer)),
			);

			expect(Exit.isFailure(exit) && String(exit.cause)).toContain(
				'no registry for the ecosystem "other" in this run',
			);
		}),
	);
});
