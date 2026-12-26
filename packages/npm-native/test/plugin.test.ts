import { access, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { NodeCrypto, NodeServices } from "@effect/platform-node";
import { beforeEach, expect, layer, vi } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";

import { defaultBundleOptions, Layout, TransportFailureVisibility } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { ManagerRunner, npmNativePlugin } from "@packall/npm-native";
import { layerManagerRunner } from "@packall/npm-native/node";
import { layerNpmrc } from "@packall/npm/node";
import { npmPlugin } from "@packall/npm/plugin";
import { Transport } from "@packall/plugin";
import { fakeNpm } from "./fake-npm.js";

const host = Host.make({
	toolVersion: "test",
	default: "npm",
	experimentalPolicy: "deny",
	plugins: [
		["npm", npmPlugin],
		["npm-native", npmNativePlugin, { aliases: ["npm-n"], experimental: true }],
	],
});
const request = {
	specs: ["npm-n:odd@^1"],
	experimental: ["npm-native"],
	layout: Layout.Dir,
	report: "files",
} as const;
const version = "1.0.0";
const pins = JSON.stringify({
	lockfileVersion: 3,
	packages: {
		"": { dependencies: { odd: "^1" } },
		"node_modules/odd": {
			version,
			dependencies: { number: "^1", absent: "*" },
			optionalDependencies: { absent: "*" },
		},
		"node_modules/number": { version },
	},
});
const available = vi.fn<typeof ManagerRunner.Service.available>();
const lock = vi.fn<typeof ManagerRunner.Service.lock>();
let integrity: string | undefined;
const downloads = { active: 0, peak: 0 };
const client = HttpClient.make((req, url) => {
	const name = url.pathname.slice(1);
	if (!name.endsWith(".tgz")) {
		const tarball = "https://registry.invalid/" + name + "/-/" + name + "-" + version + ".tgz";
		const versions = { [version]: { name, version, dist: { tarball, integrity } } };
		const packument = { name, "dist-tags": { latest: version }, versions };
		return Effect.succeed(HttpClientResponse.fromWeb(req, Response.json(packument)));
	}
	// Yield while a download is open, so concurrent downloads overlap on the scheduler.
	return Effect.gen(function* () {
		downloads.peak = Math.max(downloads.peak, ++downloads.active);
		for (let turn = 0; turn < 5; turn++) yield* Effect.yieldNow;
		downloads.active--;
		return HttpClientResponse.fromWeb(req, new Response("archive"));
	});
});
const layers = Layer.mergeAll(
	NodeServices.layer,
	NodeCrypto.layerDigest,
	layerArchiver,
	layerNpmrc,
	Layer.succeed(ManagerRunner, { available, lock }),
	Layer.succeed(Transport, {
		layerFor: () => Layer.succeed(HttpClient.HttpClient, client),
		canProbeRoot: false,
		readsEveryHeader: false,
		failureVisibility: TransportFailureVisibility.Opaque,
	}),
);
beforeEach(() => {
	integrity = undefined;
	Object.assign(downloads, { active: 0, peak: 0 });
	available.mockReset().mockReturnValue(Effect.succeed(true));
	lock.mockReset().mockImplementation(({ cwd }) =>
		Effect.tryPromise(() => writeFile(join(cwd, "package-lock.json"), pins)),
	);
});

const scratch = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	return { fs, dir: yield* fs.makeTempDirectoryScoped({ prefix: "packall-test-" }) };
});

function bundle(
	outDir: string,
	options: Record<string, unknown>,
	specs: readonly string[] = request.specs,
	events: Host.BundleEvent[] = [],
) {
	return host
		.bundle({
			...request,
			outDir,
			options: { "npm-native": options },
			specs,
			onEvent: (event) => events.push(event),
		})
		.pipe(Effect.provide(layers));
}

const warned = (message: string) =>
	expect.objectContaining({ kind: "warning", message: expect.stringContaining(message) });

layer(NodeServices.layer)("npm-native", (it) => {
	it.effect("keeps npm as default and checks approval before execution", () =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			expect(host.inspect({ specs: ["odd"] }).routes[0]?.registration).toBe("npm");
			const run = host
				.bundle({ ...request, outDir: dir, experimental: [] })
				.pipe(Effect.provide(layers));
			expect((yield* Effect.flip(run)).code).toBe("policy");
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("forwards individual tokens, preserves archive bytes and never invents hashes", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const arg = ["--prefer-offline", "--fetch-retries=1", "--fetch-retries=2"];
			const report = yield* bundle(dir, { manager: "npm", arg });
			expect(lock).toHaveBeenCalledWith(
				expect.objectContaining({ manager: "npm", args: arg }),
			);
			expect(report.files.map((f) => f.path).toSorted()).toEqual([
				"number/-/number-1.0.0.tgz",
				"odd/-/odd-1.0.0.tgz",
			]);
			expect(yield* fs.readFileString(join(dir, "odd/-/odd-1.0.0.tgz"))).toBe("archive");
			expect(yield* fs.readFileString(join(dir, "bundle-files.json"))).toContain(
				'"verified": false',
			);
			expect(yield* fs.exists(lock.mock.calls[0]?.[0].cwd ?? dir)).toBe(false);
		}),
	);

	it.effect("rejects an advertised checksum mismatch before writing output", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			integrity = "sha512-" + Buffer.alloc(64).toString("base64");
			expect(yield* Effect.flip(bundle(dir, { manager: "npm" }))).toMatchObject({
				_tag: "BundleError",
			});
			expect(yield* fs.readDirectory(dir)).toEqual([]);
		}),
	);

	it.effect.each([
		"unexpected@1",
		"--fetch-retries 2",
		"-",
		"-v",
		"--help",
		"--ignore-scripts=false",
		"--prefix=/tmp",
		"-C",
		"--global",
		"--config.lockfile=false",
		"--",
		"--prefi=../target",
		"--PREFI=../target",
		"--no-no-prefix=../target",
		"--ignore-s=false",
		"--package-lock-",
		"--userc=x",
		"--workspace-d=x",
		"--config.lockfileDir=../target",
		"--config.lockfile.dir=../target",
		"--config.lockfile_dir=../target",
		"--config.globalPnpmfile=../hooks.cjs",
		"--config.workspaceDir=../target",
		"--C=../target",
		"--aC=../target",
		"--g",
		"--dS",
		"-L",
	])("reserves %s", (arg) =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			expect(yield* Effect.flip(bundle(dir, { arg: [arg] }))).toMatchObject({
				_tag: "BundleError",
			});
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("forwards flags that only resemble reserved ones", () =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			const arg = [
				"--workspace=web",
				"--workspaces",
				"--filter=web",
				"--prefer-offline",
				"--legacy-peer-deps",
				"--lockfile-version=3",
				"--ca=x",
				"--no-optional",
				"--config.strictPeerDependencies=false",
				"--config.lockfile-include-tarball-url=true",
				"-w",
			];
			yield* bundle(dir, { manager: "npm", arg });
			expect(lock).toHaveBeenCalledWith(expect.objectContaining({ args: arg }));
		}),
	);

	it.effect("prefers packageManager to a lock and explains a missing executable", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ packageManager: "bun@1.3.9" }),
			);
			yield* fs.writeFileString(join(dir, "package-lock.json"), pins);
			available.mockReturnValue(Effect.succeed(false));
			const events: Host.BundleEvent[] = [];
			yield* Effect.flip(bundle(dir, {}, ["npm-n:" + dir], events));
			expect(available.mock.calls).toEqual([["bun"]]);
			expect(events).toContainEqual(warned("bun on PATH"));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("reads a pinned UPM graph without spawning", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const path = join(dir, "upm.lock");
			yield* fs.writeFileString(
				path,
				JSON.stringify({
					lockfileVersion: 1,
					root: { dependencies: { odd: version } },
					packages: {
						"odd@1.0.0": { dependencies: { number: version } },
						"number@1.0.0": {},
					},
				}),
			);
			const report = yield* bundle(dir, {}, ["npm-n:" + path]);
			expect(report.files).toHaveLength(2);
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("aborts the worker before releasing its scratch directory", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const running = yield* Deferred.make<void>();
			let stopped = false;
			lock.mockImplementation(({ signal, cwd }) =>
				Effect.uninterruptible(
					Effect.gen(function* () {
						const aborted = new Promise<void>((resolve) =>
							signal.addEventListener("abort", () => resolve(), { once: true }),
						);
						yield* Deferred.succeed(running, undefined);
						yield* Effect.promise(() => aborted);
						yield* Effect.promise(() => writeFile(join(cwd, "stopped"), ""));
						stopped = true;
					}),
				),
			);
			const fiber = yield* Effect.forkChild(bundle(dir, { manager: "npm" }));
			yield* Deferred.await(running);
			yield* Fiber.interrupt(fiber);
			expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true);
			expect(stopped).toBe(true);
			expect(yield* fs.exists(lock.mock.calls[0]?.[0].cwd ?? dir)).toBe(false);
		}),
	);

	it.effect("refuses missing required dependencies", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const path = join(dir, "package-lock.json");
			yield* fs.writeFileString(path, pins.replace("optionalDependencies", "unused"));
			expect((yield* Effect.flip(bundle(dir, {}, ["npm-n:" + path]))).code).toBe("manager");
			expect(yield* fs.readDirectory(dir)).toEqual(["package-lock.json"]);
		}),
	);

	it.effect("falls back in PATH order and cleans up a failed lock command", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(join(dir, "package.json"), "{}");
			available.mockImplementation((m) => Effect.succeed(m === "bun"));
			lock.mockReturnValue(Effect.fail(new Error("failed")));
			yield* Effect.flip(bundle(dir, {}, ["npm-n:" + dir]));
			expect(available.mock.calls).toEqual([["npm"], ["pnpm"], ["bun"]]);
			expect(yield* fs.exists(lock.mock.calls[0]?.[0].cwd ?? dir)).toBe(false);
		}),
	);

	it.effect("keeps a scoped tag and range in the isolated manifest", () =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			let manifest = "";
			lock.mockImplementation(({ cwd }) =>
				Effect.tryPromise(async () => {
					manifest = await readFile(join(cwd, "package.json"), "utf8");
					throw new Error("fixture ends before download");
				}),
			);
			yield* Effect.flip(
				bundle(dir, { manager: "npm" }, ["npm-n:@example/odd@next", "npm-n:number@^2"]),
			);
			expect(JSON.parse(manifest)).toEqual({
				private: true,
				dependencies: { "@example/odd": "next", number: "^2" },
			});
		}),
	);

	it.effect.each([
		["tools/app", "tools/*"],
		[".web", ".web"],
	] as const)("selects declared member %s and leaves source behind", ([relative, pattern]) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const member = join(dir, relative);
			yield* fs.makeDirectory(member, { recursive: true });
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ workspaces: [pattern] }),
			);
			yield* fs.writeFileString(
				join(member, "package.json"),
				JSON.stringify({ name: "web", dependencies: { odd: "1" } }),
			);
			yield* fs.writeFileString(join(member, "source.js"), "");
			const graph = JSON.stringify({
				lockfileVersion: 3,
				packages: {
					"": { dependencies: { other: "1" } },
					[relative]: { dependencies: { odd: "1" } },
					"node_modules/odd": { version },
					"node_modules/other": { version },
				},
			});
			yield* fs.writeFileString(join(dir, "package-lock.json"), graph);
			let files: string[] = [];
			lock.mockImplementation(({ cwd }) =>
				Effect.tryPromise(async () => {
					files = await readdir(join(cwd, relative));
					await writeFile(join(cwd, "package-lock.json"), graph);
				}),
			);
			const report = yield* bundle(dir, {}, ["npm-n:" + member]);
			expect(files).toEqual(["package.json"]);
			expect(report.files.map((file) => file.path)).toEqual(["odd/-/odd-1.0.0.tgz"]);
		}),
	);

	it.effect("keeps mixed engine and native requests separate", () =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			const report = yield* bundle(dir, { manager: "npm" }, ["other@1.0.0", "npm-n:odd"]);
			expect(new Set(report.files.map((file) => file.registration))).toEqual(
				new Set(["npm", "npm-native"]),
			);
		}),
	);

	it.effect.each(["--dry-run", "--dryRun=true", "--config.dry-run", "--no-save", "--version"])(
		"rejects %s before running against a changed manifest",
		(flag) =>
			Effect.gen(function* () {
				const { fs, dir } = yield* scratch;
				yield* fs.writeFileString(
					join(dir, "package.json"),
					JSON.stringify({ dependencies: { changed: "1" } }),
				);
				yield* fs.writeFileString(join(dir, "package-lock.json"), pins);
				const error = yield* Effect.flip(bundle(dir, { arg: [flag] }, ["npm-n:" + dir]));
				expect(error.code).toBe("manager");
				expect(lock).not.toHaveBeenCalled();
				expect(available).not.toHaveBeenCalled();
			}),
	);

	it.effect("requires fresh lock output even if a manager exits successfully", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ dependencies: { changed: "1" } }),
			);
			yield* fs.writeFileString(join(dir, "package-lock.json"), pins);
			lock.mockReturnValue(Effect.void);
			const error = yield* Effect.flip(bundle(dir, {}, ["npm-n:" + dir]));
			expect(error.code).toBe("manager");
			expect(lock).toHaveBeenCalledOnce();
			expect(yield* fs.readFileString(join(dir, "package-lock.json"))).toBe(pins);
			expect(yield* fs.readDirectory(dir)).toHaveLength(2);
		}),
	);

	it.effect.each([
		{
			missing: "child",
			root: { dependencies: { odd: version } },
			packages: { "odd@1.0.0": { dependencies: { number: version } } },
		},
		{
			missing: "root",
			root: { dependencies: { odd: version, number: version } },
			packages: { "odd@1.0.0": {} },
		},
		{
			missing: "root pin",
			root: {
				specs: { dependencies: { odd: "1", number: "1" } },
				dependencies: { odd: version },
			},
			packages: { "odd@1.0.0": {} },
		},
	])(
		"rejects a missing required UPM $missing without writing a partial bundle",
		({ root, packages }) =>
			Effect.gen(function* () {
				const { fs, dir } = yield* scratch;
				const path = join(dir, "upm.lock");
				yield* fs.writeFileString(
					path,
					JSON.stringify({ lockfileVersion: 1, root, packages }),
				);
				expect((yield* Effect.flip(bundle(dir, {}, ["npm-n:" + path]))).code).toBe(
					"manager",
				);
				expect(yield* fs.readDirectory(dir)).toEqual(["upm.lock"]);
			}),
	);

	it.effect("includes pinned optional UPM children and tolerates absent optional pins", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const path = join(dir, "upm.lock");
			const root = {
				specs: { optionalDependencies: { absent: "1" } },
				dependencies: { odd: version, absent: version },
			};
			const packages = {
				"odd@1.0.0": { optionalDependencies: { number: version, missing: version } },
				"number@1.0.0": {},
			};
			yield* fs.writeFileString(path, JSON.stringify({ lockfileVersion: 1, root, packages }));
			const report = yield* bundle(dir, {}, ["npm-n:" + path]);
			expect(report.files.map((file) => file.path).toSorted()).toEqual([
				"number/-/number-1.0.0.tgz",
				"odd/-/odd-1.0.0.tgz",
			]);
		}),
	);

	it.effect.each([undefined, ["packages/*"], ["tools/*", "!tools/app"]])(
		"keeps tools/app standalone under an unrelated parent %j",
		(patterns) =>
			Effect.gen(function* () {
				const { fs, dir } = yield* scratch;
				const child = join(dir, "tools", "app");
				yield* fs.makeDirectory(child, { recursive: true });
				yield* fs.writeFileString(
					join(child, "package.json"),
					JSON.stringify({ dependencies: { odd: "1" } }),
				);
				yield* fs.writeFileString(
					join(dir, "package.json"),
					JSON.stringify({ packageManager: "bun@1.3.9", workspaces: patterns }),
				);
				yield* fs.writeFileString(join(dir, "bun.lock"), "");
				const report = yield* bundle(dir, {}, ["npm-n:" + child]);
				expect(available.mock.calls).toEqual([["npm"]]);
				expect(report.files).toHaveLength(2);
			}),
	);

	it.effect("rejects a missing required UPM pin even when the optional version exists", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const path = join(dir, "upm.lock");
			const packages = {
				"odd@1.0.0": {
					dependencies: { number: "2.0.0" },
					optionalDependencies: { number: version },
				},
				"number@1.0.0": {},
			};
			yield* fs.writeFileString(
				path,
				JSON.stringify({
					lockfileVersion: 1,
					root: { dependencies: { odd: version } },
					packages,
				}),
			);
			expect((yield* Effect.flip(bundle(dir, {}, ["npm-n:" + path]))).code).toBe("manager");
			expect(yield* fs.readDirectory(dir)).toEqual(["upm.lock"]);
		}),
	);

	it.effect.each([true, false])("keeps a required UPM pin when optional is %s", (optional) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const path = join(dir, "upm.lock");
			const packages = {
				"odd@1.0.0": {
					dependencies: { number: version },
					optionalDependencies: { number: "2.0.0" },
				},
				"number@1.0.0": {},
				...(!optional ? { "number@2.0.0": {} } : {}),
			};
			yield* fs.writeFileString(
				path,
				JSON.stringify({
					lockfileVersion: 1,
					root: { dependencies: { odd: version } },
					packages,
				}),
			);
			const report = yield* bundle(dir, { optional }, ["npm-n:" + path]);
			expect(report.files.map((f) => f.path).toSorted()).toEqual([
				"number/-/number-1.0.0.tgz",
				"odd/-/odd-1.0.0.tgz",
			]);
		}),
	);

	it.effect(
		"uses pnpm workspace patterns to select the manager and copy only matching members",
		() =>
			Effect.gen(function* () {
				const { fs, dir } = yield* scratch;
				const app = join(dir, "tools/app");
				yield* fs.makeDirectory(app, { recursive: true });
				yield* fs.makeDirectory(join(dir, ".cache"));
				yield* fs.writeFileString(join(dir, ".cache/package.json"), "{}");
				yield* fs.writeFileString(
					join(dir, "package.json"),
					JSON.stringify({ private: true }),
				);
				yield* fs.writeFileString(
					join(dir, "pnpm-workspace.yaml"),
					"packages:\n  - 'tools/*'\n",
				);
				yield* fs.writeFileString(
					join(app, "package.json"),
					JSON.stringify({ dependencies: { odd: "1" } }),
				);
				let files: string[] = [];
				lock.mockImplementation(({ cwd }) =>
					Effect.tryPromise(async () => {
						files = await readdir(cwd);
						await writeFile(
							join(cwd, "pnpm-lock.yaml"),
							"lockfileVersion: '9.0'\nimporters:\n  tools/app:\n    dependencies:\n      odd: {specifier: '1', version: 1.0.0}\npackages:\n  odd@1.0.0: {}\nsnapshots:\n  odd@1.0.0: {}\n",
						);
					}),
				);
				const report = yield* bundle(dir, {}, ["npm-n:" + app]);
				expect(available.mock.calls).toEqual([["pnpm"]]);
				expect(files.toSorted()).toEqual(["package.json", "pnpm-workspace.yaml", "tools"]);
				expect(report.files.map((f) => f.path)).toEqual(["odd/-/odd-1.0.0.tgz"]);
			}),
	);

	it.effect.each([
		["npm", "apps/web", "tools/api"],
		["pnpm", "tools/api", "apps/web"],
	] as const)(
		"uses %s declarations for both root and member runs",
		([manager, selected, other]) =>
			Effect.gen(function* () {
				const { fs, dir } = yield* scratch;
				const root = join(dir, "mixed");
				for (const member of [selected, other]) {
					yield* fs.makeDirectory(join(root, member), { recursive: true });
					yield* fs.writeFileString(
						join(root, member, "package.json"),
						JSON.stringify({ name: member.split("/")[1], dependencies: { odd: "1" } }),
					);
				}
				yield* fs.writeFileString(
					join(root, "package.json"),
					JSON.stringify({
						workspaces: ["apps/*"],
						packageManager: manager === "npm" ? "pnpm@10.6.1" : "npm@11.12.0",
					}),
				);
				yield* fs.writeFileString(
					join(root, "pnpm-workspace.yaml"),
					"packages:\n  - 'tools/*'\n",
				);
				const original = yield* fs.readFileString(join(root, "package.json"));
				const scratchManifests: string[] = [];
				const copies: string[][] = [];
				lock.mockImplementation(({ cwd }) =>
					Effect.tryPromise(async () => {
						scratchManifests.push(await readFile(join(cwd, "package.json"), "utf8"));
						copies.push(await readdir(cwd, { recursive: true }));
						throw new Error("fixture ends before download");
					}),
				);
				yield* Effect.flip(bundle(dir, { manager }, ["npm-n:" + root]));
				yield* Effect.flip(bundle(dir, { manager }, ["npm-n:" + join(root, selected)]));
				yield* Effect.flip(bundle(dir, { manager }, ["npm-n:" + join(root, other)]));
				expect(available.mock.calls).toEqual([[manager], [manager], [manager]]);
				expect(copies).toHaveLength(3);
				expect(yield* fs.readFileString(join(root, "package.json"))).toBe(original);
				for (const text of scratchManifests.slice(0, 2))
					expect(JSON.parse(text)).toEqual({ workspaces: ["apps/*"] });
				for (const files of copies.slice(0, 2)) {
					expect(files).toContain(join(selected, "package.json"));
					expect(files).not.toContain(join(other, "package.json"));
					expect(files.includes("pnpm-workspace.yaml")).toBe(manager === "pnpm");
				}
				expect(copies[2]).toEqual(["package.json"]);
			}),
	);

	it.effect("refuses to silently use a pnpm fallback for a package.json-only workspace", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ workspaces: ["apps/*"] }),
			);
			available.mockImplementation((m) => Effect.succeed(m === "pnpm"));
			const error = yield* Effect.flip(bundle(dir, {}, ["npm-n:" + dir]));
			expect(error.code).toBe("manager");
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	const mixedLocks = (relative: string) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const member = join(dir, relative);
			yield* fs.makeDirectory(member, { recursive: true });
			yield* fs.writeFileString(
				join(member, "package.json"),
				JSON.stringify({ dependencies: { odd: "1" } }),
			);
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ workspaces: ["apps/*"] }),
			);
			yield* fs.writeFileString(
				join(dir, "pnpm-workspace.yaml"),
				"packages:\n  - 'tools/*'\n",
			);
			yield* fs.writeFileString(join(dir, "package-lock.json"), pins);
			yield* fs.writeFileString(join(dir, "pnpm-lock.yaml"), "");
			return { dir, spec: "npm-n:" + member };
		});

	it.effect("ignores unrelated ambiguous locks outside a workspace", () =>
		Effect.gen(function* () {
			const { dir, spec } = yield* mixedLocks("standalone");
			const report = yield* bundle(dir, {}, [spec]);
			expect(report.files).toHaveLength(2);
			expect(available.mock.calls).toEqual([["npm"]]);
		}),
	);

	it.effect.each(["apps/web", "tools/api"])(
		"checks both lock candidates for %s before probing PATH",
		(relative) =>
			Effect.gen(function* () {
				const { dir, spec } = yield* mixedLocks(relative);
				const events: Host.BundleEvent[] = [];
				expect((yield* Effect.flip(bundle(dir, {}, [spec], events))).code).toBe("manager");
				expect(events).toContainEqual(warned("Multiple locks"));
				expect(available).not.toHaveBeenCalled();
				expect(lock).not.toHaveBeenCalled();
			}),
	);

	it.effect("explains duplicate specs before running a manager", () =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			const events: Host.BundleEvent[] = [];
			yield* Effect.flip(
				bundle(dir, { manager: "npm" }, ["npm-n:odd@1", "npm-n:odd@2"], events),
			);
			expect(events).toContainEqual(warned("Use distinct npm package specs"));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("explains a UPM workspace lock", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const path = join(dir, "upm.lock");
			yield* fs.writeFileString(
				path,
				JSON.stringify({ lockfileVersion: 1, root: {}, workspaces: {}, packages: {} }),
			);
			const events: Host.BundleEvent[] = [];
			yield* Effect.flip(bundle(dir, {}, ["npm-n:" + path], events));
			expect(events).toContainEqual(warned("UPM workspace locks are unsupported"));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("carries only the project's registry routing into the scratch .npmrc", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const routing = [
				"registry=http://127.0.0.1:1/",
				"@synthetic:registry = http://127.0.0.1:2/",
				"//127.0.0.1:2/:_authToken=${SYNTHETIC_TOKEN}",
			];
			const other = ["ignore-scripts=false", "prefix=/elsewhere", "; comment"];
			yield* fs.writeFileString(join(dir, ".npmrc"), [...other, ...routing].join("\n"));
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ dependencies: { "@synthetic/odd": "1" } }),
			);
			let npmrc = "";
			lock.mockImplementation(({ cwd }) =>
				Effect.tryPromise(async () => {
					npmrc = await readFile(join(cwd, ".npmrc"), "utf8");
					throw new Error("fixture ends before download");
				}),
			);
			yield* Effect.flip(bundle(dir, { manager: "npm" }, ["npm-n:" + dir]));
			expect(npmrc).toBe(routing.join("\n") + "\n");
		}),
	);

	it.effect.each([
		{ dependencies: { odd: "1", local: "file:./vendor/local" } },
		{ devDependencies: { tool: "./tools/tool" } },
		{ optionalDependencies: { linked: "link:../linked" } },
		{ overrides: { number: { ".": "file:./number.tgz" } } },
		{ optionalDependencies: { local: ".\\vendor\\local" } },
		{ optionalDependencies: { local: "..\\vendor\\local" } },
		{ optionalDependencies: { local: "C:\\vendor\\local" } },
		{ optionalDependencies: { local: "~/vendor/local" } },
		{ optionalDependencies: { odd: "odd.tgz" } },
		{ dependencies: { odd: "./vendor/odd-1.0.0.tar.gz" } },
		{ dependencies: { local: "vendor\\local" } },
		{ dependencies: { local: "vendor/packages/local" } },
	])("rejects local inputs before spawning: %j", (manifest) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.makeDirectory(join(dir, "vendor/local"), { recursive: true });
			yield* fs.writeFileString(
				join(dir, "vendor/local/package.json"),
				JSON.stringify({ name: "local", dependencies: { number: "1" } }),
			);
			yield* fs.writeFileString(join(dir, "package.json"), JSON.stringify(manifest));
			const events: Host.BundleEvent[] = [];
			const error = yield* Effect.flip(
				bundle(dir, { manager: "npm" }, ["npm-n:" + dir], events),
			);
			expect(error.code).toBe("manager");
			expect(events).toContainEqual(warned("Local dependency"));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect.each([
		{
			manager: "pnpm",
			manifest: {},
			yaml: "patchedDependencies:\n  odd@1.0.0: patches/odd.patch\n",
		},
		{
			manager: "pnpm",
			manifest: { pnpm: { patchedDependencies: { "odd@1.0.0": "p.patch" } } },
		},
		{ manager: "bun", manifest: { patchedDependencies: { "odd@1.0.0": "p.patch" } } },
	])("rejects $manager patches before spawning", ({ manager, manifest, yaml }) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ ...manifest, dependencies: { odd: "1" } }),
			);
			if (yaml) yield* fs.writeFileString(join(dir, "pnpm-workspace.yaml"), yaml);
			const events: Host.BundleEvent[] = [];
			const error = yield* Effect.flip(bundle(dir, { manager }, ["npm-n:" + dir], events));
			expect(error.code).toBe("manager");
			expect(events).toContainEqual(warned("Patched dependencies"));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect.each([
		["npm", "Pass the project's npm lockfile instead."],
		["pnpm", "Bundle the registry packages it depends on as separate specs."],
		["bun", "Bundle the registry packages it depends on as separate specs."],
	] as const)("gives %s advice its lockfile reader can keep", ([manager, advice]) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ dependencies: { local: "file:./vendor/local" } }),
			);
			const events: Host.BundleEvent[] = [];
			yield* Effect.flip(bundle(dir, { manager }, ["npm-n:" + dir], events));
			expect(events).toContainEqual(warned(advice));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect.each([
		["npm", { pnpm: { overrides: { number: "link:./vendor/number" } } }, true],
		["npm", { resolutions: { number: "file:./number.tgz" } }, true],
		["pnpm", { overrides: { number: "link:./vendor/number" } }, true],
		["pnpm", { pnpm: { overrides: { number: "link:./vendor/number" } } }, false],
		["bun", { resolutions: { number: "file:./number.tgz" } }, false],
		["npm", { overrides: { "@babel/types": "$@babel/types" } }, true],
		["npm", { overrides: { odd: { ".": "$odd", "@scope/number": "$odd" } } }, true],
		["pnpm", { pnpm: { overrides: { "@babel/types": "$@babel/types" } } }, true],
		[
			"npm",
			{ dependencies: { local: "file:./vendor/local" }, overrides: { local: "$local" } },
			false,
		],
	] as const)("checks only the overrides %s reads: %j", ([manager, fields, runs]) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ dependencies: { odd: "1" }, ...fields }),
			);
			yield* Effect.exit(bundle(dir, { manager }, ["npm-n:" + dir]));
			expect(lock.mock.calls.length).toBe(runs ? 1 : 0);
		}),
	);

	it.effect.each([
		[".pnpmfile.cjs", "", ".pnpmfile.cjs"],
		[".pnpmfile.mjs", "", ".pnpmfile.mjs"],
		[".npmrc", "pnpmfile=hooks.cjs", "The pnpmfile setting in .npmrc"],
		[".npmrc", "color=true\n global-pnpmfile = /hooks.cjs", "The pnpmfile setting in .npmrc"],
		["pnpm-workspace.yaml", "pnpmfile: hooks.cjs", "The pnpmfile setting in pnpm-workspace"],
		["pnpm-workspace.yaml", "globalPnpmfile: /hooks.cjs", "The globalPnpmfile setting in pnpm"],
		["pnpm-workspace.yaml", "pnpmfile: ''\nglobalPnpmfile: /h.cjs", "The globalPnpmfile sett"],
		["pnpm-workspace.yaml", "<<: { pnpmfile: hooks.cjs }", "The pnpmfile setting in pnpm-work"],
		["pnpm-workspace.yaml", "lockfileDir: ../target", "The lockfileDir setting in pnpm-work"],
		["pnpm-workspace.yaml", "<<: { lockfileDir: .. }", "The lockfileDir setting in pnpm-work"],
	] as const)(
		"rejects pnpm hooks and lock redirection from %s (%j) before spawning",
		([name, text, source]) =>
			Effect.gen(function* () {
				const { fs, dir } = yield* scratch;
				yield* fs.writeFileString(
					join(dir, "package.json"),
					JSON.stringify({ dependencies: { odd: "1" } }),
				);
				yield* fs.writeFileString(join(dir, name), text);
				const events: Host.BundleEvent[] = [];
				yield* Effect.flip(bundle(dir, { manager: "pnpm" }, ["npm-n:" + dir], events));
				expect(events).toContainEqual(warned(source));
				expect(events).toContainEqual(warned("Pass the project's lockfile instead"));
				expect(lock).not.toHaveBeenCalled();
				// Only pnpm reads them.
				yield* bundle(dir, { manager: "npm" }, ["npm-n:" + dir]);
				expect(lock).toHaveBeenCalledOnce();
			}),
	);

	it.effect.each([
		["catalog:", "catalog: { odd: ./vendor/odd }", "Local dependency ./vendor/odd"],
		["catalog:old", "catalogs: { old: { odd: 'link:odd' } }", "Local dependency link:odd"],
		["catalog:", "catalog: { odd: ^1.0.0 }", undefined],
	] as const)("rejects only local paths behind %s in %j", ([spec, yaml, warning]) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ dependencies: { odd: spec } }),
			);
			yield* fs.writeFileString(join(dir, "pnpm-workspace.yaml"), yaml);
			const events: Host.BundleEvent[] = [];
			yield* Effect.exit(bundle(dir, { manager: "pnpm" }, ["npm-n:" + dir], events));
			if (warning) expect(events).toContainEqual(warned(warning));
			expect(lock).toHaveBeenCalledTimes(warning ? 0 : 1);
		}),
	);

	it.effect("applies YAML merge keys when finding members and their workspace root", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const member = join(dir, "apps/web");
			const workspace = join(dir, "pnpm-workspace.yaml");
			yield* fs.makeDirectory(member, { recursive: true });
			yield* fs.writeFileString(join(dir, "package.json"), "{}");
			yield* fs.writeFileString(join(member, "package.json"), "{}");
			const pinned = "<<: { packages: [apps/*] }\noverrides: { odd: 1.0.0 }\n";
			yield* fs.writeFileString(workspace, pinned);
			const staged: string[] = [];
			lock.mockImplementation(({ cwd }) =>
				Effect.tryPromise(async () => {
					await access(join(cwd, "apps/web/package.json"));
					staged.push(await readFile(join(cwd, "pnpm-workspace.yaml"), "utf8"));
				}),
			);
			for (const project of [dir, member])
				yield* Effect.exit(bundle(project, { manager: "pnpm" }, ["npm-n:" + project]));
			expect(staged).toEqual([pinned, pinned]);

			lock.mockClear();
			yield* fs.writeFileString(
				workspace,
				"<<: { packages: [apps/*], lockfileDir: ../target }",
			);
			const events: Host.BundleEvent[] = [];
			yield* Effect.flip(bundle(member, { manager: "pnpm" }, ["npm-n:" + member], events));
			expect(events).toContainEqual(warned("The lockfileDir setting in pnpm-workspace.yaml"));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("explains Yarn projects and lockfiles, and lets another manager resolve them", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const member = join(dir, "packages/web");
			yield* fs.makeDirectory(member, { recursive: true });
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({ workspaces: ["packages/*"], dependencies: { odd: "1" } }),
			);
			yield* fs.writeFileString(join(member, "package.json"), "{}");
			yield* fs.writeFileString(join(dir, "yarn.lock"), "# yarn lockfile v1");
			const events: Host.BundleEvent[] = [];
			for (const path of [dir, member, join(dir, "yarn.lock")])
				yield* Effect.flip(bundle(dir, {}, ["npm-n:" + path], events));
			const uses = warned("This project uses yarn, which is unsupported");
			expect(events.filter((event) => event.kind === "warning")).toEqual([
				uses,
				uses,
				warned("yarn.lock is unsupported"),
			]);
			expect(lock).not.toHaveBeenCalled();
			yield* bundle(dir, { manager: "npm" }, ["npm-n:" + dir]);
			expect(lock).toHaveBeenCalledOnce();
		}),
	);

	it.effect("counts yarn.lock among the locks before reading workspace hints", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const member = join(dir, "packages/web");
			yield* fs.makeDirectory(member, { recursive: true });
			yield* fs.writeFileString(join(dir, "package.json"), "{}");
			yield* fs.writeFileString(join(member, "package.json"), "{}");
			yield* fs.writeFileString(join(dir, "pnpm-workspace.yaml"), "packages: [packages/*]");
			yield* fs.writeFileString(join(dir, "yarn.lock"), "");
			const messages = (path: string) =>
				Effect.gen(function* () {
					const events: Host.BundleEvent[] = [];
					yield* Effect.flip(bundle(dir, {}, ["npm-n:" + path], events));
					return events;
				});
			expect(yield* messages(dir)).toContainEqual(warned("This project uses yarn"));
			expect(yield* messages(member)).toContainEqual(warned("This project uses yarn"));
			yield* fs.writeFileString(join(dir, "package-lock.json"), pins);
			expect(yield* messages(dir)).toContainEqual(warned("Multiple locks"));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("explains a pinned version the registry does not serve", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const file = join(dir, "package-lock.json");
			yield* fs.writeFileString(file, pins.replaceAll('"1.0.0"', '"9.0.0"'));
			const events: Host.BundleEvent[] = [];
			const error = yield* Effect.flip(bundle(dir, {}, ["npm-n:" + file], events));
			expect(error.code).toBe("manager");
			expect(events).toContainEqual(warned("odd@9.0.0"));
			expect(events).toContainEqual(warned("Refresh the lockfile"));
		}),
	);

	it.effect("explains an unreadable lockfile", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const file = join(dir, "package-lock.json");
			yield* fs.writeFileString(file, "{");
			const events: Host.BundleEvent[] = [];
			yield* Effect.flip(bundle(dir, {}, ["npm-n:" + file], events));
			expect(events).toContainEqual(warned("package-lock.json: "));
		}),
	);

	it.effect.each([
		["lockfileVersion: *SYNTHETIC", "syntax error."],
		["lockfileVersion: !SYN!THETIC x", "syntax error at line 1, column 18."],
		["lockfileVersion: |SYNTHETIC\n x", "syntax error at line 1, column 19."],
		["lockfileVersion: '9.0'\ntoken=SYNTHETIC: [\n", "syntax error at line 3, column 1."],
	] as const)("reports only where the lockfile %j is malformed", ([content, reason]) =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const file = join(dir, "pnpm-lock.yaml");
			yield* fs.writeFileString(file, content);
			const events: Host.BundleEvent[] = [];
			yield* Effect.flip(bundle(dir, {}, ["npm-n:" + file], events));
			expect(events.filter((event) => event.kind === "warning")).toEqual([
				warned(`pnpm-lock.yaml: ${reason}`),
			]);
			expect(JSON.stringify(events)).not.toMatch(/SYN!?THETIC/);
		}),
	);

	it.effect("reports a real manager's error code and none of its other output", () =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			const runner = yield* ManagerRunner.pipe(Effect.provide(layerManagerRunner));
			lock.mockImplementation(runner.lock);
			yield* fakeNpm(1, [
				'npm warn invalid config fetch-retries="SYNTHETIC" set in command line options',
				"  │ GET https://registry.invalid/odd.tgz?",
				"  │ token=SYNTHETIC",
				"npm error code E403",
			]);
			const events: Host.BundleEvent[] = [];
			const options = { manager: "npm", arg: ["--fetch-retries=SYNTHETIC"] };
			yield* Effect.flip(bundle(dir, options, undefined, events));
			expect(events.filter((event) => event.kind === "warning")).toEqual([
				warned("npm exited with code 1 and reported E403."),
			]);
			expect(JSON.stringify(events)).not.toContain("SYNTHETIC");
		}),
	);

	it.effect("keeps registry, remote tarball and hosted specs", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const dependencies = {
				odd: "^1",
				remote: "https://registry.invalid/remote/-/remote-1.0.0.tgz",
				hosted: "user/repo",
				hostedTarball: "vendor/odd-1.0.0.tar.gz",
				scp: "git@github.com:user/repo.git",
				git: "git+https://github.com/user/repo.git#v1",
				aliased: "npm:number@1",
			};
			yield* fs.writeFileString(join(dir, "package.json"), JSON.stringify({ dependencies }));
			const report = yield* bundle(dir, { manager: "npm" }, ["npm-n:" + dir]);
			expect(lock).toHaveBeenCalledOnce();
			expect(report.files).toHaveLength(2);
		}),
	);

	it.effect("lets npm resolve a project whose patches only pnpm and Bun read", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			yield* fs.writeFileString(
				join(dir, "package.json"),
				JSON.stringify({
					dependencies: { odd: "1" },
					patchedDependencies: { "odd@1.0.0": "p.patch" },
					pnpm: { patchedDependencies: { "odd@1.0.0": "p.patch" } },
				}),
			);
			const report = yield* bundle(dir, { manager: "npm" }, ["npm-n:" + dir]);
			expect(report.files).toHaveLength(2);
		}),
	);

	it.effect("reads npm-shrinkwrap.json as a pinned npm graph", () =>
		Effect.gen(function* () {
			const { fs, dir } = yield* scratch;
			const path = join(dir, "npm-shrinkwrap.json");
			yield* fs.writeFileString(path, pins);
			const report = yield* bundle(dir, {}, ["npm-n:" + path]);
			expect(report.files).toHaveLength(2);
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect.each(["..", ".\\missing", "..\\missing"])("treats %s as a project path", (spec) =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			const events: Host.BundleEvent[] = [];
			yield* Effect.flip(bundle(dir, { manager: "npm" }, ["npm-n:" + spec], events));
			expect(events).toContainEqual(warned("Missing package.json"));
			expect(lock).not.toHaveBeenCalled();
		}),
	);

	it.effect("downloads archives concurrently up to the shared limit", () =>
		Effect.gen(function* () {
			const { dir } = yield* scratch;
			const limit = defaultBundleOptions.concurrency;
			const names = Array.from({ length: limit + 4 }, (_, index) => "pkg" + index);
			const graph = JSON.stringify({
				lockfileVersion: 3,
				packages: {
					"": { dependencies: Object.fromEntries(names.map((name) => [name, "1"])) },
					...Object.fromEntries(
						names.map((name) => ["node_modules/" + name, { version }]),
					),
				},
			});
			lock.mockImplementation(({ cwd }) =>
				Effect.tryPromise(() => writeFile(join(cwd, "package-lock.json"), graph)),
			);
			const report = yield* bundle(dir, { manager: "npm" }, ["npm-n:pkg0"]);
			expect(report.files).toHaveLength(names.length);
			expect(downloads.peak).toBeGreaterThan(1);
			expect(downloads.peak).toBeLessThanOrEqual(limit);
		}),
	);
});
