import { NodeCrypto } from "@effect/platform-node";
import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import { describe, expect, expectTypeOf, it } from "vitest";

import { allPlatforms, platformTargets, TransportFailureVisibility } from "@packall/core";
import { Host } from "@packall/host";
import type { HarnessOptions } from "@packall/plugin";
import { Plugin, Setting, Transport } from "@packall/plugin";
import { pypiPlugin, pypiSettings } from "../src/plugin/index.js";
import { DEFAULT_INDEX } from "../src/registry.js";
import { makeFakeIndex } from "./fake-index.js";
import { recorded, servable } from "./fixtures.js";

const defaultHarness: HarnessOptions = {
	prod: false,
	platforms: allPlatforms,
	requestTimeoutMs: 10_000,
	retries: 2,
	registryFallback: false,
};

describe("@packall/pypi/plugin", () => {
	it("exposes static discovery metadata and the expected service requirements", () => {
		expect.soft(Plugin.isPlugin(pypiPlugin)).toBe(true);
		expect.soft(pypiPlugin.metadata).toMatchObject({
			display: { icon: "logos:python", color: "blue" },
			id: "pypi",
			kind: "engine",
			examples: ["requests==2.32.3", "numpy==2.2.6"],
			harness: ["prod", "platforms", "requestTimeoutMs", "retries", "registryFallback"],
		});
		expect
			.soft(pypiPlugin.metadata.options.map((option) => option.option))
			.toEqual(["indexes", "python", "sdist"]);
		const help = pypiPlugin.metadata.options.find(
			(option) => option.name === "indexes",
		)?.description;
		expect(help).toContain(`An empty list uses ${DEFAULT_INDEX}`);
		expect(help).toContain("Only the first");
		expect(help).toContain("harness.registryFallback");
		expect(help).toContain("only when the project is missing");
		expectTypeOf<Plugin.Requirements<typeof pypiPlugin>>().toEqualTypeOf<
			Transport | Digest.Digest | Scope.Scope
		>();
	});

	it("decodes scoped defaults, index URLs, Python targets and reusable preset overrides", async () => {
		const defaults = await Effect.runPromise(Setting.decode(pypiSettings, undefined));
		expect.soft(defaults).toEqual({ indexes: [], sdist: true });

		const configured = await Effect.runPromise(
			Setting.decode(pypiSettings, {
				indexes: ["https://pypi.example/simple"],
				python: ["3.12", "cp311"],
				sdist: false,
			}),
		);
		expect.soft(configured).toEqual({
			indexes: ["https://pypi.example/simple/"],
			python: [
				{ asked: "3.12", version: "3.12", cpython: false },
				{ asked: "cp311", version: "3.11", cpython: true },
			],
			sdist: false,
		});

		const emptyPython = await Effect.runPromise(Setting.decode(pypiSettings, { python: [] }));
		expect.soft(emptyPython.python).toEqual([]);

		const preset = {
			...pypiSettings,
			sdist: pypiSettings.sdist.pipe(Setting.withDefault(false)),
		} satisfies Setting.Fields;
		const presetDecoded = await Effect.runPromise(Setting.decode(preset, undefined));
		const originalDecoded = await Effect.runPromise(Setting.decode(pypiSettings, undefined));
		expect.soft(presetDecoded.sdist).toBe(false);
		expect.soft(originalDecoded.sdist).toBe(true);
	});

	it.each(["not a URL", "file:///tmp/simple/", "ftp://mirror.example/"])(
		"rejects %s as a Simple API index",
		async (index) => {
			const error = await Effect.runPromise(
				Effect.flip(Setting.decode(pypiSettings, { indexes: [index] })),
			);
			expect(error).toMatchObject({
				_tag: "SettingInputError",
				issues: [{ path: ["indexes", 0] }],
			});
		},
	);

	it("rejects embedded credentials and unknown Python targets", async () => {
		const withCredentials = await Effect.runPromise(
			Effect.flip(
				Setting.decode(pypiSettings, {
					indexes: ["https://user:secret-pass@pypi.example/simple/"],
				}),
			),
		);
		expect.soft(withCredentials).toMatchObject({
			_tag: "SettingInputError",
			issues: [{ path: ["indexes", 0] }],
		});
		expect.soft(withCredentials.message).not.toContain("secret-pass");

		const badPython = await Effect.runPromise(
			Effect.flip(Setting.decode(pypiSettings, { python: ["3.12,py39"] })),
		);
		expect.soft(badPython._tag).toBe("SettingInputError");

		const blankPython = await Effect.runPromise(
			Effect.flip(Setting.decode(pypiSettings, { python: ["   "] })),
		);
		expect.soft(blankPython._tag).toBe("SettingInputError");
	});

	it("keeps harness inputs separate from scoped settings in rules", async () => {
		const explicit = await Effect.runPromise(
			Setting.decode(pypiSettings, { python: ["3.12"], sdist: false }),
		);
		const rules = pypiPlugin.rules({
			harness: {
				...defaultHarness,
				prod: true,
				platforms: platformTargets([{ os: "linux", cpu: "x64" }]),
			},
			settings: explicit,
		});
		expect.soft(rules.manifestOptions([])).toEqual({
			python: [],
			pythonFrom: "--python",
			platforms: "linux-x64",
			sdist: false,
		});
		expect.soft(rules.environments()).toEqual(["Python 3.12 on linux-x64"]);

		const empty = await Effect.runPromise(Setting.decode(pypiSettings, { python: [] }));
		const narrowed = pypiPlugin.rules({ harness: defaultHarness, settings: empty });
		expect.soft(narrowed.manifestOptions([])).toMatchObject({ pythonFrom: "default" });
	});

	it("enforces host experimental policy and resolves a dry run through Host.make without a terminal", async () => {
		const mirror = "https://pypi.mirror.example/simple/";
		const index = makeFakeIndex(
			[
				recorded("requests"),
				servable("certifi"),
				servable("charset-normalizer"),
				servable("idna"),
				servable("urllib3"),
			],
			{ indexUrl: mirror },
		);

		const host = Host.make({
			toolVersion: "1.0.0",
			default: "pypi",
			experimentalPolicy: "deny",
			plugins: [["pypi", pypiPlugin, { aliases: ["py"], experimental: true }]],
		});

		const transport = Layer.succeed(Transport)({
			layerFor: () => Layer.succeed(HttpClient.HttpClient)(index.client),
			canProbeRoot: false,
			readsEveryHeader: true,
			failureVisibility: TransportFailureVisibility.Detailed,
		});
		const services = Layer.mergeAll(transport, NodeCrypto.layerDigest);

		const blocked = await Effect.runPromise(
			Effect.flip(
				host.bundle({
					specs: ["requests==2.32.3"],
					options: { pypi: { indexes: [mirror], python: ["3.12"] } },
					dryRun: true,
				}),
			).pipe(Effect.provide(services)),
		);
		expect.soft(blocked.code).toBe("policy");
		expect.soft(index.log).toEqual([]);

		const report = await Effect.runPromise(
			host
				.bundle({
					specs: ["py:requests==2.32.3"],
					options: { py: { indexes: [mirror], python: ["3.12"] } },
					experimental: ["py"],
					dryRun: true,
				})
				.pipe(Effect.provide(services)),
		);
		expect.soft(report.approved).toEqual(["pypi"]);
		expect.soft(report.files.some((file) => file.path.includes("requests-2.32.3"))).toBe(true);
		expect.soft(index.log.every((url) => !url.startsWith(DEFAULT_INDEX))).toBe(true);
	});
});
