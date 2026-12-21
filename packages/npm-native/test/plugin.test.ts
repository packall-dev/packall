import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeCrypto, NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Layout, TransportFailureVisibility } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { ManagerRunner, npmNativePlugin } from "@packall/npm-native";
import { layerNpmrc } from "@packall/npm/node";
import { npmPlugin } from "@packall/npm/plugin";
import { Transport } from "@packall/plugin";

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
let outDir: string;
let integrity: string | undefined;
const client = HttpClient.make((req, url) => {
	const name = url.pathname.slice(1);
	const dist = {
		tarball: "https://registry.invalid/" + name + "/-/" + name + "-" + version + ".tgz",
		integrity,
	};
	const response = name.endsWith(".tgz")
		? new Response("archive")
		: Response.json({
				name,
				"dist-tags": { latest: version },
				versions: { [version]: { name, version, dist } },
			});
	return Effect.succeed(HttpClientResponse.fromWeb(req, response));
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
beforeEach(async () => {
	outDir = await mkdtemp(join(tmpdir(), "packall-test-"));
	integrity = undefined;
	available.mockReset().mockReturnValue(Effect.succeed(true));
	lock.mockReset().mockImplementation(({ cwd }) =>
		Effect.tryPromise(() => writeFile(join(cwd, "package-lock.json"), pins)),
	);
});
afterEach(async () => {
	await rm(outDir, { recursive: true, force: true });
});
function bundle(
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

it("keeps npm as default and checks approval before execution", async () => {
	expect(host.inspect({ specs: ["odd"] }).routes[0]?.registration).toBe("npm");
	const run = host.bundle({ ...request, outDir, experimental: [] }).pipe(Effect.provide(layers));
	expect((await Effect.runPromise(Effect.flip(run))).code).toBe("policy");
	expect(lock).not.toHaveBeenCalled();
});

it("forwards individual tokens, preserves archive bytes and never invents hashes", async () => {
	const arg = ["--prefer-offline", "--fetch-retries=1", "--fetch-retries=2"];
	const report = await Effect.runPromise(bundle({ manager: "npm", arg }));
	expect(lock).toHaveBeenCalledWith(expect.objectContaining({ manager: "npm", args: arg }));
	expect(report.files.map((f) => f.path).toSorted()).toEqual([
		"number/-/number-1.0.0.tgz",
		"odd/-/odd-1.0.0.tgz",
	]);
	expect(await readFile(join(outDir, "odd/-/odd-1.0.0.tgz"), "utf8")).toBe("archive");
	expect(await readFile(join(outDir, "bundle-files.json"), "utf8")).toContain(
		'"verified": false',
	);
	await expect(readdir(lock.mock.calls[0]?.[0].cwd ?? outDir)).rejects.toMatchObject({
		code: "ENOENT",
	});
});

it("rejects an advertised checksum mismatch before writing output", async () => {
	integrity = "sha512-" + Buffer.alloc(64).toString("base64");
	await expect(Effect.runPromise(bundle({ manager: "npm" }))).rejects.toMatchObject({
		_tag: "BundleError",
	});
	expect(await readdir(outDir)).toEqual([]);
});

it.each([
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
])("reserves %s", async (arg) => {
	await expect(Effect.runPromise(bundle({ arg: [arg] }))).rejects.toMatchObject({
		_tag: "BundleError",
	});
	expect(lock).not.toHaveBeenCalled();
});

it("prefers packageManager to a lock and explains a missing executable", async () => {
	await writeFile(join(outDir, "package.json"), JSON.stringify({ packageManager: "bun@1.3.9" }));
	await writeFile(join(outDir, "package-lock.json"), pins);
	available.mockReturnValue(Effect.succeed(false));
	const events: Host.BundleEvent[] = [];
	await Effect.runPromise(Effect.flip(bundle({}, ["npm-n:" + outDir], events)));
	expect(available.mock.calls).toEqual([["bun"]]);
	expect(events).toContainEqual(
		expect.objectContaining({
			kind: "warning",
			message: expect.stringContaining("bun on PATH"),
		}),
	);
	expect(lock).not.toHaveBeenCalled();
});

it("reads a pinned UPM graph without spawning", async () => {
	const path = join(outDir, "upm.lock");
	await writeFile(
		path,
		JSON.stringify({
			lockfileVersion: 1,
			root: { dependencies: { odd: version } },
			packages: { "odd@1.0.0": { dependencies: { number: version } }, "number@1.0.0": {} },
		}),
	);
	const report = await Effect.runPromise(bundle({}, ["npm-n:" + path]));
	expect(report.files).toHaveLength(2);
	expect(lock).not.toHaveBeenCalled();
});

it("aborts the worker before releasing its scratch directory", async () => {
	const controller = new AbortController();
	let stopped = false;
	lock.mockImplementation(({ signal, cwd }) =>
		Effect.uninterruptible(
			Effect.tryPromise(async () => {
				const done = new Promise<void>((resolve) =>
					signal.addEventListener("abort", () => resolve(), { once: true }),
				);
				controller.abort();
				await done;
				await writeFile(join(cwd, "stopped"), "");
				stopped = true;
			}),
		),
	);
	await expect(
		Effect.runPromise(bundle({ manager: "npm" }), { signal: controller.signal }),
	).rejects.toThrow(/interrupt/i);
	expect(stopped).toBe(true);
	await expect(readdir(lock.mock.calls[0]?.[0].cwd ?? outDir)).rejects.toMatchObject({
		code: "ENOENT",
	});
});

it("refuses missing required dependencies", async () => {
	const path = join(outDir, "package-lock.json");
	await writeFile(path, pins.replace("optionalDependencies", "unused"));
	expect((await Effect.runPromise(Effect.flip(bundle({}, ["npm-n:" + path])))).code).toBe(
		"manager",
	);
	expect(await readdir(outDir)).toEqual(["package-lock.json"]);
});

it("falls back in PATH order and cleans up a failed lock command", async () => {
	await writeFile(join(outDir, "package.json"), "{}");
	available.mockImplementation((m) => Effect.succeed(m === "bun"));
	lock.mockReturnValue(Effect.fail(new Error("failed")));
	await Effect.runPromise(Effect.flip(bundle({}, ["npm-n:" + outDir])));
	expect(available.mock.calls).toEqual([["npm"], ["pnpm"], ["bun"]]);
	await expect(readdir(lock.mock.calls[0]?.[0].cwd ?? outDir)).rejects.toMatchObject({
		code: "ENOENT",
	});
});

it("keeps a scoped tag and range in the isolated manifest", async () => {
	let manifest = "";
	lock.mockImplementation(({ cwd }) =>
		Effect.tryPromise(async () => {
			manifest = await readFile(join(cwd, "package.json"), "utf8");
			throw new Error("fixture ends before download");
		}),
	);
	await Effect.runPromise(
		Effect.flip(bundle({ manager: "npm" }, ["npm-n:@example/odd@next", "npm-n:number@^2"])),
	);
	expect(JSON.parse(manifest)).toEqual({
		private: true,
		dependencies: { "@example/odd": "next", number: "^2" },
	});
});

it.each([
	["tools/app", "tools/*"],
	[".web", ".web"],
])("selects declared member %s and leaves source behind", async (relative, pattern) => {
	const member = join(outDir, relative);
	await mkdir(member, { recursive: true });
	await writeFile(join(outDir, "package.json"), JSON.stringify({ workspaces: [pattern] }));
	await writeFile(
		join(member, "package.json"),
		JSON.stringify({ name: "web", dependencies: { odd: "1" } }),
	);
	await writeFile(join(member, "source.js"), "");
	const graph = JSON.stringify({
		lockfileVersion: 3,
		packages: {
			"": { dependencies: { other: "1" } },
			[relative]: { dependencies: { odd: "1" } },
			"node_modules/odd": { version },
			"node_modules/other": { version },
		},
	});
	await writeFile(join(outDir, "package-lock.json"), graph);
	let files: string[] = [];
	lock.mockImplementation(({ cwd }) =>
		Effect.tryPromise(async () => {
			files = await readdir(join(cwd, relative));
			await writeFile(join(cwd, "package-lock.json"), graph);
		}),
	);
	const report = await Effect.runPromise(bundle({}, ["npm-n:" + member]));
	expect(files).toEqual(["package.json"]);
	expect(report.files.map((file) => file.path)).toEqual(["odd/-/odd-1.0.0.tgz"]);
});

it("keeps mixed engine and native requests separate", async () => {
	const report = await Effect.runPromise(
		bundle({ manager: "npm" }, ["other@1.0.0", "npm-n:odd"]),
	);
	expect(new Set(report.files.map((file) => file.registration))).toEqual(
		new Set(["npm", "npm-native"]),
	);
});

it.each(["--dry-run", "--dryRun=true", "--config.dry-run", "--no-save", "--version"])(
	"rejects %s before running against a changed manifest",
	async (flag) => {
		await writeFile(
			join(outDir, "package.json"),
			JSON.stringify({ dependencies: { changed: "1" } }),
		);
		await writeFile(join(outDir, "package-lock.json"), pins);
		const error = await Effect.runPromise(
			Effect.flip(bundle({ arg: [flag] }, ["npm-n:" + outDir])),
		);
		expect(error.code).toBe("manager");
		expect(lock).not.toHaveBeenCalled();
		expect(available).not.toHaveBeenCalled();
	},
);

it("requires fresh lock output even if a manager exits successfully", async () => {
	await writeFile(
		join(outDir, "package.json"),
		JSON.stringify({ dependencies: { changed: "1" } }),
	);
	await writeFile(join(outDir, "package-lock.json"), pins);
	lock.mockReturnValue(Effect.void);
	const error = await Effect.runPromise(Effect.flip(bundle({}, ["npm-n:" + outDir])));
	expect(error.code).toBe("manager");
	expect(lock).toHaveBeenCalledOnce();
	expect(await readFile(join(outDir, "package-lock.json"), "utf8")).toBe(pins);
	expect(await readdir(outDir)).toHaveLength(2);
});

it.each([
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
	async ({ root, packages }) => {
		const path = join(outDir, "upm.lock");
		await writeFile(path, JSON.stringify({ lockfileVersion: 1, root, packages }));
		expect((await Effect.runPromise(Effect.flip(bundle({}, ["npm-n:" + path])))).code).toBe(
			"manager",
		);
		expect(await readdir(outDir)).toEqual(["upm.lock"]);
	},
);

it("includes pinned optional UPM children and tolerates absent optional pins", async () => {
	const path = join(outDir, "upm.lock");
	const root = {
		specs: { optionalDependencies: { absent: "1" } },
		dependencies: { odd: version, absent: version },
	};
	const packages = {
		"odd@1.0.0": { optionalDependencies: { number: version, missing: version } },
		"number@1.0.0": {},
	};
	await writeFile(path, JSON.stringify({ lockfileVersion: 1, root, packages }));
	const report = await Effect.runPromise(bundle({}, ["npm-n:" + path]));
	expect(report.files.map((file) => file.path).toSorted()).toEqual([
		"number/-/number-1.0.0.tgz",
		"odd/-/odd-1.0.0.tgz",
	]);
});
it.each([undefined, ["packages/*"], ["tools/*", "!tools/app"]])(
	"keeps tools/app standalone under an unrelated parent %j",
	async (patterns) => {
		const child = join(outDir, "tools", "app");
		await mkdir(child, { recursive: true });
		await writeFile(
			join(child, "package.json"),
			JSON.stringify({ dependencies: { odd: "1" } }),
		);
		await writeFile(
			join(outDir, "package.json"),
			JSON.stringify({ packageManager: "bun@1.3.9", workspaces: patterns }),
		);
		await writeFile(join(outDir, "bun.lock"), "");
		const report = await Effect.runPromise(bundle({}, ["npm-n:" + child]));
		expect(available.mock.calls).toEqual([["npm"]]);
		expect(report.files).toHaveLength(2);
	},
);

it("rejects a missing required UPM pin even when the optional version exists", async () => {
	const path = join(outDir, "upm.lock");
	const packages = {
		"odd@1.0.0": {
			dependencies: { number: "2.0.0" },
			optionalDependencies: { number: version },
		},
		"number@1.0.0": {},
	};
	await writeFile(
		path,
		JSON.stringify({ lockfileVersion: 1, root: { dependencies: { odd: version } }, packages }),
	);
	expect((await Effect.runPromise(Effect.flip(bundle({}, ["npm-n:" + path])))).code).toBe(
		"manager",
	);
	expect(await readdir(outDir)).toEqual(["upm.lock"]);
});

it.each([true, false])("keeps a required UPM pin when optional is %s", async (optional) => {
	const path = join(outDir, "upm.lock");
	const packages = {
		"odd@1.0.0": {
			dependencies: { number: version },
			optionalDependencies: { number: "2.0.0" },
		},
		"number@1.0.0": {},
		...(!optional ? { "number@2.0.0": {} } : {}),
	};
	await writeFile(
		path,
		JSON.stringify({ lockfileVersion: 1, root: { dependencies: { odd: version } }, packages }),
	);
	const report = await Effect.runPromise(bundle({ optional }, ["npm-n:" + path]));
	expect(report.files.map((f) => f.path).toSorted()).toEqual([
		"number/-/number-1.0.0.tgz",
		"odd/-/odd-1.0.0.tgz",
	]);
});

it("uses pnpm workspace patterns to select the manager and copy only matching members", async () => {
	const app = join(outDir, "tools/app");
	await mkdir(app, { recursive: true });
	await mkdir(join(outDir, ".cache"));
	await writeFile(join(outDir, ".cache/package.json"), "{}");
	await writeFile(join(outDir, "package.json"), JSON.stringify({ private: true }));
	await writeFile(join(outDir, "pnpm-workspace.yaml"), "packages:\n  - 'tools/*'\n");
	await writeFile(join(app, "package.json"), JSON.stringify({ dependencies: { odd: "1" } }));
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
	const report = await Effect.runPromise(bundle({}, ["npm-n:" + app]));
	expect(available.mock.calls).toEqual([["pnpm"]]);
	expect(files.toSorted()).toEqual(["package.json", "pnpm-workspace.yaml", "tools"]);
	expect(report.files.map((f) => f.path)).toEqual(["odd/-/odd-1.0.0.tgz"]);
});

it.each([
	["npm", "apps/web", "tools/api"],
	["pnpm", "tools/api", "apps/web"],
] as const)(
	"uses %s declarations for both root and member runs",
	async (manager, selected, other) => {
		const root = join(outDir, "mixed");
		for (const member of [selected, other]) {
			// oxlint-disable-next-line no-await-in-loop -- Create each member before writing its manifest.
			await mkdir(join(root, member), { recursive: true });
			// oxlint-disable-next-line no-await-in-loop -- Write into the directory created above.
			await writeFile(
				join(root, member, "package.json"),
				JSON.stringify({ name: member.split("/")[1], dependencies: { odd: "1" } }),
			);
		}
		await writeFile(
			join(root, "package.json"),
			JSON.stringify({
				workspaces: ["apps/*"],
				packageManager: manager === "npm" ? "pnpm@10.6.1" : "npm@11.12.0",
			}),
		);
		await writeFile(join(root, "pnpm-workspace.yaml"), "packages:\n  - 'tools/*'\n");
		const original = await readFile(join(root, "package.json"), "utf8");
		const scratch: string[] = [];
		const copies: string[][] = [];
		lock.mockImplementation(({ cwd }) =>
			Effect.tryPromise(async () => {
				scratch.push(await readFile(join(cwd, "package.json"), "utf8"));
				copies.push(await readdir(cwd, { recursive: true }));
				throw new Error("fixture ends before download");
			}),
		);
		await Effect.runPromise(Effect.flip(bundle({ manager }, ["npm-n:" + root])));
		await Effect.runPromise(
			Effect.flip(bundle({ manager }, ["npm-n:" + join(root, selected)])),
		);
		await Effect.runPromise(Effect.flip(bundle({ manager }, ["npm-n:" + join(root, other)])));
		expect(available.mock.calls).toEqual([[manager], [manager], [manager]]);
		expect(copies).toHaveLength(3);
		expect(await readFile(join(root, "package.json"), "utf8")).toBe(original);
		for (const text of scratch.slice(0, 2))
			expect(JSON.parse(text)).toEqual({ workspaces: ["apps/*"] });
		for (const files of copies.slice(0, 2)) {
			expect(files).toContain(join(selected, "package.json"));
			expect(files).not.toContain(join(other, "package.json"));
			expect(files.includes("pnpm-workspace.yaml")).toBe(manager === "pnpm");
		}
		expect(copies[2]).toEqual(["package.json"]);
	},
);

it("refuses to silently use a pnpm fallback for a package.json-only workspace", async () => {
	await writeFile(join(outDir, "package.json"), JSON.stringify({ workspaces: ["apps/*"] }));
	available.mockImplementation((m) => Effect.succeed(m === "pnpm"));
	const error = await Effect.runPromise(Effect.flip(bundle({}, ["npm-n:" + outDir])));
	expect(error.code).toBe("manager");
	expect(lock).not.toHaveBeenCalled();
});

async function mixedLocks(relative: string) {
	const member = join(outDir, relative);
	await mkdir(member, { recursive: true });
	await writeFile(join(member, "package.json"), JSON.stringify({ dependencies: { odd: "1" } }));
	await writeFile(join(outDir, "package.json"), JSON.stringify({ workspaces: ["apps/*"] }));
	await writeFile(join(outDir, "pnpm-workspace.yaml"), "packages:\n  - 'tools/*'\n");
	await writeFile(join(outDir, "package-lock.json"), pins);
	await writeFile(join(outDir, "pnpm-lock.yaml"), "");
	return "npm-n:" + member;
}

it("ignores unrelated ambiguous locks outside a workspace", async () => {
	const report = await Effect.runPromise(bundle({}, [await mixedLocks("standalone")]));
	expect(report.files).toHaveLength(2);
	expect(available.mock.calls).toEqual([["npm"]]);
});

it.each(["apps/web", "tools/api"])(
	"checks both lock candidates for %s before probing PATH",
	async (relative) => {
		const events: Host.BundleEvent[] = [];
		const run = bundle({}, [await mixedLocks(relative)], events);
		expect((await Effect.runPromise(Effect.flip(run))).code).toBe("manager");
		expect(events).toContainEqual(
			expect.objectContaining({
				kind: "warning",
				message: expect.stringContaining("Multiple locks"),
			}),
		);
		expect(available).not.toHaveBeenCalled();
		expect(lock).not.toHaveBeenCalled();
	},
);

it("explains duplicate specs before running a manager", async () => {
	const events: Host.BundleEvent[] = [];
	await Effect.runPromise(
		Effect.flip(bundle({ manager: "npm" }, ["npm-n:odd@1", "npm-n:odd@2"], events)),
	);
	expect(events).toContainEqual(
		expect.objectContaining({
			kind: "warning",
			message: expect.stringContaining("Use distinct npm package specs"),
		}),
	);
	expect(lock).not.toHaveBeenCalled();
});

it("explains a UPM workspace lock", async () => {
	const path = join(outDir, "upm.lock");
	await writeFile(
		path,
		JSON.stringify({ lockfileVersion: 1, root: {}, workspaces: {}, packages: {} }),
	);
	const events: Host.BundleEvent[] = [];
	await Effect.runPromise(Effect.flip(bundle({}, ["npm-n:" + path], events)));
	expect(events).toContainEqual(
		expect.objectContaining({
			kind: "warning",
			message: expect.stringContaining("UPM workspace locks are unsupported"),
		}),
	);
	expect(lock).not.toHaveBeenCalled();
});
