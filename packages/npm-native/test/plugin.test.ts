import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeCrypto, NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Layout } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { layerTransport } from "@packall/host/node";
import { npmNativePlugin } from "@packall/npm-native/node";
import { layerNpmrc } from "@packall/npm/node";
import { npmPlugin } from "@packall/npm/plugin";
import * as runner from "../src/node/install.js";

const host = Host.make({
	toolVersion: "test",
	default: "npm",
	experimentalPolicy: "deny",
	plugins: [
		["npm", npmPlugin],
		["npm-native", npmNativePlugin, { experimental: true }],
	],
});
const layers = Layer.mergeAll(
	NodeServices.layer,
	NodeCrypto.layerDigest,
	layerArchiver,
	layerNpmrc,
	layerTransport,
);
const request = {
	specs: ["npm-native:odd@1.0.0"],
	experimental: ["npm-native"],
	layout: Layout.Dir,
	report: "files",
} as const;
let outDir: string;
beforeEach(async () => {
	outDir = await mkdtemp(join(tmpdir(), "packall-test-"));
	vi.spyOn(runner, "install").mockRejectedValue(new Error("missing executable"));
});
afterEach(async () => {
	vi.restoreAllMocks();
	await rm(outDir, { recursive: true, force: true });
});

async function fixture(cwd: string) {
	for (const name of ["odd", "number"]) {
		const dir = join(cwd, "node_modules", name);
		// oxlint-disable-next-line no-await-in-loop -- Write each fixture after its directory exists.
		await mkdir(dir, { recursive: true });
		// oxlint-disable-next-line no-await-in-loop -- Write each fixture after its directory exists.
		await writeFile(
			join(dir, "package.json"),
			JSON.stringify({
				name,
				version: "1.0.0",
				main: "lib.js",
				dependencies: name === "odd" ? { number: "^1" } : {},
				devDependencies: { test: "*" },
				scripts: { install: "unused" },
			}),
		);
	}
}

it("keeps bare specs on npm and denies unapproved native requests before spawning", async () => {
	expect(host.inspect({ specs: ["odd"] }).routes[0]?.registration).toBe("npm");
	const run = host.bundle({ ...request, outDir, experimental: [] }).pipe(Effect.provide(layers));
	expect((await Effect.runPromise(Effect.flip(run))).code).toBe("policy");
	expect(runner.install).not.toHaveBeenCalled();
});

it.each(["npm", "pnpm", "bun"] as const)("stages a local project with %s", async (manager) => {
	vi.mocked(runner.install).mockImplementation(async (_, cwd) => fixture(cwd));
	const run = host
		.bundle({ ...request, outDir, options: { "npm-native": { manager } } })
		.pipe(Effect.provide(layers));
	const report = await Effect.runPromise(run);
	expect(runner.install).toHaveBeenCalledWith(
		manager,
		expect.any(String),
		expect.any(AbortSignal),
	);
	expect(report.files.map((file) => file.path)).toContain("vendor/number/package.json");
	expect(JSON.parse(await readFile(join(outDir, "package.json"), "utf8")).dependencies).toEqual({
		odd: "file:./vendor/odd",
		number: "file:./vendor/number",
	});
	expect(JSON.parse(await readFile(join(outDir, "vendor/odd/package.json"), "utf8"))).toEqual({
		name: "odd",
		version: "1.0.0",
		main: "lib.js",
	});
	expect(await readFile(join(outDir, "IMPORT.md"), "utf8")).toContain(
		"`" + runner.instructions[manager] + "`",
	);
});

it.each(["odd@latest", "file:../local", "--help", "odd@1.0.0 && echo"])(
	"rejects %s before spawning",
	async (spec) => {
		const run = host
			.bundle({ ...request, outDir, specs: ["npm-native:" + spec] })
			.pipe(Effect.provide(layers));
		expect((await Effect.runPromise(Effect.flip(run))).code).toBe("manager");
		expect(runner.install).not.toHaveBeenCalled();
	},
);

it("rejects an unknown manager during settings validation", async () => {
	const run = host
		.bundle({ ...request, outDir, options: { "npm-native": { manager: "other" } } })
		.pipe(Effect.provide(layers));
	expect((await Effect.runPromise(Effect.flip(run))).code).toBe("settings");
	expect(runner.install).not.toHaveBeenCalled();
});

it("explains a missing executable and removes the workspace", async () => {
	const events: Host.BundleEvent[] = [];
	const run = host
		.bundle({ ...request, outDir, onEvent: (event) => events.push(event) })
		.pipe(Effect.provide(layers));
	expect((await Effect.runPromise(Effect.flip(run))).code).toBe("manager");
	expect(events).toContainEqual(
		expect.objectContaining({
			kind: "warning",
			message: expect.stringContaining("npm is on PATH"),
		}),
	);
	await expect(
		readdir(vi.mocked(runner.install).mock.calls[0]?.[1] ?? outDir),
	).rejects.toMatchObject({ code: "ENOENT" });
});

it("refuses nested dependencies without publishing a partial project", async () => {
	vi.mocked(runner.install).mockImplementation(async (_, cwd) => {
		await fixture(cwd);
		await mkdir(join(cwd, "node_modules/odd/node_modules"));
	});
	const run = host.bundle({ ...request, outDir }).pipe(Effect.provide(layers));
	expect((await Effect.runPromise(Effect.flip(run))).code).toBe("manager");
	expect(await readdir(outDir)).toEqual([]);
});

it("waits for cancellation and cleanup before returning", async () => {
	const controller = new AbortController();
	vi.mocked(runner.install).mockImplementation(async (_, cwd, signal) => {
		const stopped = new Promise<void>((resolve) =>
			signal.addEventListener("abort", () => resolve(), { once: true }),
		);
		controller.abort();
		await stopped;
		await writeFile(join(cwd, "stopped"), "");
		signal.throwIfAborted();
	});
	const run = host.bundle({ ...request, outDir }).pipe(Effect.provide(layers));
	await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
		/interrupt/i,
	);
	await expect(
		readdir(vi.mocked(runner.install).mock.calls[0]?.[1] ?? outDir),
	).rejects.toMatchObject({ code: "ENOENT" });
	expect(await readdir(outDir)).toEqual([]);
});
