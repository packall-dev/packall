import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { expect, it, vi } from "vitest";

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

it("refuses unapproved, unsupported and non-pin requests before preparation", async () => {
	const { storage, prepare } = fixture();
	const request = {
		specs: [spec],
		outDir: "/bundle",
		report: "files",
		layout: Layout.Dir,
		experimental: ["pypi-native"],
	} as const;
	for (const overrides of [
		{ experimental: [] },
		{ options: { "pypi-native": { tool: "other" } } },
		{ specs: ["a==1\n-r file"] },
		{ dryRun: true },
	]) {
		const run = host.bundle({ ...request, ...overrides }).pipe(Effect.provide(storage));
		// oxlint-disable-next-line no-await-in-loop -- Share one runner across refusals.
		await expect(Effect.runPromise(run)).rejects.toMatchObject({ _tag: "BundleError" });
	}
	expect(prepare).not.toHaveBeenCalled();
});

it("refuses other target platforms before preparation", async () => {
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
	await expect(Effect.runPromise(run.pipe(Effect.provide(storage)))).rejects.toMatchObject({
		code: "manager",
	});
	expect(warnings).toEqual(["Native wheels target the running Python only."]);
	expect(prepare).not.toHaveBeenCalled();
});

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

it.each(["pip", "uv"] as const)(
	"stages the complete %s wheelhouse and releases the workspace",
	async (tool) => {
		const { storage, prepare, released } = fixture();
		const stage = vi.fn<(id: string, bytes: Uint8Array) => void>();
		const inventory = await Effect.runPromise(
			bundle(tool, stage).pipe(Effect.provide(storage)),
		);
		expect(prepare).toHaveBeenCalledWith(
			expect.objectContaining({ workspace: "/work", specs: [spec], tool }),
		);
		expect(inventory.groups[0]?.requestIds).toEqual([2]);
		expect(stage.mock.calls.map(([id]) => id)).toEqual(["dependency.whl", "root.whl"]);
		for (const [id, bytes] of stage.mock.calls) {
			expect(new TextDecoder().decode(bytes)).toBe("/work/wheels/" + id);
			expect(inventory.payloads.find((file) => file.id === id)?.hashes).toEqual([]);
		}
		expect(inventory.guide?.instructions).toContain(
			"`python -m pip install --no-index wheels/dependency.whl wheels/root.whl`",
		);
		expect(released).toHaveBeenCalledOnce();
	},
);

it("releases the workspace without staging source distributions", async () => {
	const { storage, released } = fixture(["bad.tar.gz"]);
	const stage = vi.fn<() => void>();
	await expect(
		Effect.runPromise(bundle("pip", stage).pipe(Effect.provide(storage))),
	).rejects.toThrow(/only wheels/);
	expect(stage).not.toHaveBeenCalled();
	expect(released).toHaveBeenCalledOnce();
});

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
