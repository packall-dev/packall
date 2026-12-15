import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import type * as Scope from "effect/Scope";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
	allPlatforms,
	makeProgressCollector,
	platformTargets,
	strictTls,
	TransportFailureVisibility,
} from "@packall/core";
import type { HarnessOptions } from "@packall/plugin";
import { Plugin, Setting, Transport } from "@packall/plugin";
import { Npmrc as CommandNpmrc } from "../src/command/index.js";
import { emptyNpmrc, Npmrc as RootNpmrc, parseNpmrc } from "../src/index.js";
import { npmPlugin, Npmrc as PluginNpmrc, npmSettings } from "../src/plugin/index.js";

const defaultHarness: HarnessOptions = {
	prod: false,
	platforms: allPlatforms,
	requestTimeoutMs: 10_000,
	retries: 2,
	registryFallback: false,
};

describe("@packall/npm/plugin", () => {
	it("exposes static discovery metadata and the expected service requirements", () => {
		expect.soft(Plugin.isPlugin(npmPlugin)).toBe(true);
		expect.soft(npmPlugin.metadata).toMatchObject({
			display: { icon: "package", color: "red" },
			id: "npm",
			kind: "engine",
			examples: ["lodash", "react@18.2.0", "@babel/core@^7", "typescript@next"],
			harness: ["prod", "platforms", "requestTimeoutMs", "retries", "registryFallback"],
		});
		expect
			.soft(npmPlugin.metadata.options.map((option) => option.option))
			.toEqual(["optional", "peer", "registries", "npmrc", "rewrite-tarball-host"]);
		expectTypeOf<Plugin.Requirements<typeof npmPlugin>>().toEqualTypeOf<
			Transport | PluginNpmrc | FileSystem.FileSystem | Path.Path | Scope.Scope
		>();
	});

	it("exports the same Npmrc service tag from root, /plugin and /command", () => {
		expect.soft(RootNpmrc).toBe(PluginNpmrc);
		expect.soft(PluginNpmrc).toBe(CommandNpmrc);
		expect.soft(RootNpmrc.key).toBe("@packall/npm/Npmrc");
	});

	it("decodes scoped defaults, typed registry entries and reusable preset overrides", async () => {
		const defaults = await Effect.runPromise(Setting.decode(npmSettings, undefined));
		expect.soft(defaults).toEqual({
			optional: true,
			peer: true,
			registries: [],
			rewriteTarballHost: false,
		});

		const configured = await Effect.runPromise(
			Setting.decode(npmSettings, {
				optional: false,
				peer: false,
				registries: [
					"@acme=https://npm.acme.example",
					"https://mirror.example/",
					"all=https://fallback.example",
				],
				npmrc: "./.npmrc",
				rewriteTarballHost: true,
			}),
		);
		expect.soft(configured).toEqual({
			optional: false,
			peer: false,
			registries: [
				{ _tag: "Scope", scope: "@acme", url: "https://npm.acme.example/" },
				{ _tag: "Default", url: "https://mirror.example/" },
				{ _tag: "CatchAll", url: "https://fallback.example/" },
			],
			npmrc: "./.npmrc",
			rewriteTarballHost: true,
		});

		const preset = {
			...npmSettings,
			optional: npmSettings.optional.pipe(Setting.withDefault(false)),
		} satisfies Setting.Fields;
		const presetDecoded = await Effect.runPromise(Setting.decode(preset, undefined));
		const originalDecoded = await Effect.runPromise(Setting.decode(npmSettings, undefined));
		expect.soft(presetDecoded.optional).toBe(false);
		expect.soft(originalDecoded.optional).toBe(true);
	});

	it("rejects invalid registry entries and blank npmrc paths without echoing credentials", async () => {
		const invalidRegistry = await Effect.runPromise(
			Effect.flip(
				Setting.decode(npmSettings, {
					registries: ["https://ok.example/", "ftp://user:super-secret@bad.example/"],
				}),
			),
		);
		expect.soft(invalidRegistry).toMatchObject({
			_tag: "SettingInputError",
			issues: [{ path: ["registries", 1] }],
		});
		expect.soft(invalidRegistry.message).not.toContain("super-secret");

		const blankNpmrc = await Effect.runPromise(
			Effect.flip(Setting.decode(npmSettings, { npmrc: "   " })),
		);
		expect.soft(blankNpmrc._tag).toBe("SettingInputError");
	});

	it("keeps harness inputs separate from scoped settings in rules", async () => {
		const settings = await Effect.runPromise(
			Setting.decode(npmSettings, { optional: false, peer: false }),
		);
		const rules = npmPlugin.rules({
			harness: {
				...defaultHarness,
				prod: true,
				platforms: platformTargets([{ os: "linux", cpu: "x64" }]),
			},
			settings,
		});

		expect.soft(rules.manifestOptions([])).toEqual({
			optionalDependencies: false,
			peerDependencies: false,
			platforms: "linux-x64",
		});

		const manifest = JSON.stringify({
			dependencies: { a: "1.0.0" },
			devDependencies: { b: "1.0.0" },
		});
		const read = Result.getOrThrow(rules.readInputFile("package.json", manifest, {}));
		expect.soft(read.specs.map((spec) => spec.name)).toEqual(["a"]);
	});

	it("opens a scoped registry using Transport and Npmrc with scoped settings", async () => {
		const seenPaths: Array<string | undefined> = [];
		const seenUrls: Array<string> = [];
		const seenAuth: Array<string | undefined> = [];

		const client = HttpClient.make((request) => {
			seenUrls.push(request.url);
			seenAuth.push(request.headers["authorization"]);
			if (request.url.endsWith(".tgz")) {
				return Effect.succeed(
					HttpClientResponse.fromWeb(
						request,
						new Response(new Uint8Array([1, 2, 3]), {
							status: 200,
							headers: { "content-type": "application/octet-stream" },
						}),
					),
				);
			}
			return Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					new Response(
						JSON.stringify({
							name: "@acme/kit",
							"dist-tags": { latest: "1.0.0" },
							versions: {
								"1.0.0": {
									dist: {
										tarball:
											"https://upstream.invalid/@acme/kit/-/kit-1.0.0.tgz",
									},
								},
							},
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					),
				),
			);
		});

		const settings = await Effect.runPromise(
			Setting.decode(npmSettings, {
				registries: ["@acme=https://npm.acme.example/"],
				npmrc: "/custom/.npmrc",
				rewriteTarballHost: true,
			}),
		);

		const bytes = await Effect.runPromise(
			Effect.gen(function* () {
				const registry = yield* npmPlugin.registry({ harness: defaultHarness, settings });
				expect
					.soft(registry.candidates("@acme/kit"))
					.toEqual(["https://npm.acme.example/", "https://registry.example/"]);
				const packument = yield* registry.packument(
					"@acme/kit",
					"https://npm.acme.example/",
				);
				const manifest = packument.versions["1.0.0"];
				const dist = manifest?.dists[0];
				if (manifest === undefined || dist === undefined) {
					throw new Error("Expected packument version and dist");
				}
				return yield* registry.download(manifest, dist, "https://npm.acme.example/");
			}).pipe(
				Effect.scoped,
				Effect.provide(
					Layer.mergeAll(
						FileSystem.layerNoop({}),
						Path.layer,
						Layer.succeed(PluginNpmrc)({
							load: (explicitPath) => {
								seenPaths.push(explicitPath);
								return Effect.succeed({
									config: parseNpmrc(
										"registry=https://registry.example/\n//npm.acme.example/:_authToken=tok-123",
										{},
									),
									sources: explicitPath === undefined ? [] : [explicitPath],
									tls: strictTls,
									warnings: [],
								});
							},
						}),
						Layer.succeed(Transport)({
							layerFor: () => Layer.succeed(HttpClient.HttpClient)(client),
							canProbeRoot: false,
							readsEveryHeader: false,
							failureVisibility: TransportFailureVisibility.Opaque,
						}),
					),
				),
			),
		);

		expect.soft(seenPaths).toEqual(["/custom/.npmrc"]);
		expect
			.soft(seenUrls)
			.toEqual([
				"https://npm.acme.example/@acme%2fkit",
				"https://npm.acme.example/@acme/kit/-/kit-1.0.0.tgz",
			]);
		expect.soft(seenAuth).toEqual(["Bearer tok-123", "Bearer tok-123"]);
		expect.soft(bytes).toEqual(new Uint8Array([1, 2, 3]));
		expect.soft(emptyNpmrc.entries.size).toBe(0);
	});

	it("emits Npmrc loader warnings through Progress when present", async () => {
		const warning =
			"cafile /missing/ca.pem could not be read — continuing with this machine's trust store";
		const settings = await Effect.runPromise(Setting.decode(npmSettings, undefined));
		const client = HttpClient.make((request) =>
			Effect.succeed(HttpClientResponse.fromWeb(request, new Response("{}"))),
		);

		const events = await Effect.runPromise(
			Effect.gen(function* () {
				const collector = yield* makeProgressCollector;
				yield* npmPlugin
					.registry({ harness: defaultHarness, settings })
					.pipe(Effect.provide(collector.layer));
				return yield* collector.events;
			}).pipe(
				Effect.scoped,
				Effect.provide(
					Layer.mergeAll(
						FileSystem.layerNoop({}),
						Path.layer,
						Layer.succeed(PluginNpmrc)({
							load: () =>
								Effect.succeed({
									config: emptyNpmrc,
									sources: [],
									tls: strictTls,
									warnings: [warning],
								}),
						}),
						Layer.succeed(Transport)({
							layerFor: () => Layer.succeed(HttpClient.HttpClient)(client),
							canProbeRoot: false,
							readsEveryHeader: false,
							failureVisibility: TransportFailureVisibility.Opaque,
						}),
					),
				),
			),
		);

		expect(events).toEqual([{ _tag: "Warning", message: warning }]);
	});
});
