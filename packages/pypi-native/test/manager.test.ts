import { expect, it, vi } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { allPlatforms, Layout, platformTargets } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { ManagerRunner, pypiNativePlugin } from "../src/index.js";

const spec = "markdown-it-py==3.0.0";
const host = Host.make({
	default: "pypi-native",
	toolVersion: "test",
	experimentalPolicy: "deny",
	plugins: [["pypi-native", pypiNativePlugin, { experimental: true }]],
});

function fixture(names = ["root.whl", "dependency.whl"]) {
	const released = vi.fn<() => void>();
	const prepare = vi.fn<() => Effect.Effect<void>>(() => Effect.void);
	const storage = Layer.mergeAll(
		Path.layer,
		Digest.layerWebCrypto,
		layerArchiver,
		Layer.succeed(ManagerRunner)({ prepare }),
		FileSystem.layerNoop({
			makeTempDirectoryScoped: () =>
				Effect.acquireRelease(Effect.succeed("/work"), () => Effect.sync(released)),
			readDirectory: () => Effect.succeed(names),
			readFile: (path) => Effect.succeed(new TextEncoder().encode(path)),
		}),
	);
	return { storage, prepare, released };
}

it.effect.each([
	["an unapproved manager", { experimental: [] }],
	["an unsupported tool", { options: { "pypi-native": { tool: "other" } } }],
	["a spec that is not a pin", { specs: ["a==1\n-r file"] }],
	["a dry run", { dryRun: true }],
] as const)("refuses %s before preparation", ([_case, overrides]) =>
	Effect.gen(function* () {
		const { storage, prepare } = fixture();
		const run = host.bundle({
			specs: [spec],
			outDir: "/bundle",
			report: "files",
			layout: Layout.Dir,
			experimental: ["pypi-native"],
			...overrides,
		});
		const error = yield* Effect.flip(run.pipe(Effect.provide(storage)));
		expect.soft(error).toMatchObject({ _tag: "BundleError" });
		expect.soft(prepare).not.toHaveBeenCalled();
	}),
);

it.effect("refuses other target platforms before preparation", () =>
	Effect.gen(function* () {
		const { storage, prepare } = fixture();
		const warnings: string[] = [];
		const run = host.bundle({
			specs: [spec],
			outDir: "/bundle",
			report: "files",
			experimental: ["pypi-native"],
			harness: { platforms: platformTargets([{ os: "linux", cpu: "x64" }]) },
			onEvent: (event) => {
				if (event.kind === "warning") warnings.push(event.message);
			},
		});
		const error = yield* Effect.flip(run.pipe(Effect.provide(storage)));
		expect.soft(error).toMatchObject({ code: "manager" });
		expect.soft(warnings).toEqual(["Native wheels target the running Python only."]);
		expect.soft(prepare).not.toHaveBeenCalled();
	}),
);

function bundle(
	tool: "pip" | "uv",
	stage: (id: string, bytes: Uint8Array) => void,
	signal = new AbortController().signal,
) {
	const result = pypiNativePlugin.prepareBundle({
		registration: "pypi-native",
		requests: [{ id: 2, spec }],
		settings: { tool },
		harness: {
			prod: false,
			platforms: allPlatforms,
			requestTimeoutMs: 1000,
			retries: 0,
			registryFallback: false,
		},
		signal,
		mode: "bundle",
		stage,
		emit: () => {},
	});
	if (!Effect.isEffect(result)) throw new Error("Expected Effect preparation");
	return result;
}

it.effect.each(["pip", "uv"] as const)(
	"stages the complete %s wheelhouse and releases the workspace",
	(tool) =>
		Effect.gen(function* () {
			const { storage, prepare, released } = fixture();
			const stage = vi.fn<(id: string, bytes: Uint8Array) => void>();
			const inventory = yield* bundle(tool, stage).pipe(Effect.provide(storage));
			expect
				.soft(prepare)
				.toHaveBeenCalledWith(
					expect.objectContaining({ workspace: "/work", specs: [spec], tool }),
				);
			expect.soft(inventory.groups[0]?.requestIds).toEqual([2]);
			const staged = stage.mock.calls.map(([id, bytes]) => [
				id,
				new TextDecoder().decode(bytes),
			]);
			expect.soft(staged).toEqual([
				["dependency.whl", "/work/wheels/dependency.whl"],
				["root.whl", "/work/wheels/root.whl"],
			]);
			expect.soft(inventory.payloads.map(({ id, hashes }) => ({ id, hashes }))).toEqual([
				{ id: "dependency.whl", hashes: [] },
				{ id: "root.whl", hashes: [] },
			]);
			expect
				.soft(inventory.guide?.instructions)
				.toContain(
					"`python -m pip install --no-index wheels/dependency.whl wheels/root.whl`",
				);
			expect.soft(released).toHaveBeenCalledOnce();
		}),
);

it.effect("releases the workspace without staging source distributions", () =>
	Effect.gen(function* () {
		const { storage, released } = fixture(["bad.tar.gz"]);
		const stage = vi.fn<() => void>();
		const error = yield* Effect.flip(bundle("pip", stage).pipe(Effect.provide(storage)));
		expect.soft(String(error)).toMatch(/only wheels/);
		expect.soft(stage).not.toHaveBeenCalled();
		expect.soft(released).toHaveBeenCalledOnce();
	}),
);

it.each(["input signal", "fiber"])(
	"stops the runner before releasing its workspace when the %s is cancelled",
	async (source) => {
		const input = new AbortController();
		const fiber = new AbortController();
		const { storage, prepare, released } = fixture();
		const stopped = vi.fn<() => void>();
		prepare.mockReturnValue(Effect.never.pipe(Effect.ensuring(Effect.sync(stopped))));
		const run = Effect.runPromise(
			bundle("pip", () => {}, input.signal).pipe(Effect.provide(storage)),
			{ signal: fiber.signal },
		);
		await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
		(source === "fiber" ? fiber : input).abort();
		await expect(run).rejects.toThrow(/interrupt/i);
		expect(stopped).toHaveBeenCalledBefore(released);
		expect(released).toHaveBeenCalledOnce();
	},
);

it("never starts the runner when the input is aborted before the Effect runs", async () => {
	const input = new AbortController();
	const { storage, prepare } = fixture();
	const effect = bundle("pip", () => {}, input.signal).pipe(Effect.provide(storage));
	input.abort();
	await expect(Effect.runPromise(effect)).rejects.toThrow(/interrupt/i);
	expect(prepare).not.toHaveBeenCalled();
});
