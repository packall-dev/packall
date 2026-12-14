import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeCrypto, NodeFileSystem, NodePath } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { describe, expect, it, vi } from "vitest";

import { Ecosystem, Layout, platformTargets } from "@packall/core";
import type { Inventory, PackageManifest, Registry, SpecParse } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { Plugin, Setting } from "@packall/plugin";

class Rules extends Ecosystem {
	readonly #suffix = "/pkg";
	readonly id = "registry";
	readonly lockfiles = [];
	parseSpec(raw: string): SpecParse {
		return {
			_tag: "Parsed",
			spec: {
				raw,
				name: raw,
				selector: { _tag: "Exact", version: "1" },
				condition: raw === "skip" ? "never" : undefined,
			},
		};
	}
	override conditionHolds() {
		return false;
	}
	formatPackage(name: string) {
		return name;
	}
	formatSpec(name: string) {
		return name;
	}
	readInputFile(): never {
		throw new Error("Unexpected input file");
	}
	selectVersions() {
		return Result.succeed(["1"]);
	}
	compareVersions() {
		return 0;
	}
	metadataFiles(manifest: PackageManifest) {
		return manifest.dists;
	}
	followsEdge() {
		return false;
	}
	edgeTarget(): never {
		throw new Error("Unexpected edge");
	}
	includes() {
		return true;
	}
	platformsOf() {
		return [];
	}
	manifestOptions() {
		return {};
	}
	treePath(name: string) {
		return name + this.#suffix;
	}
	flatFileName(name: string) {
		return name;
	}
	fileSafeName(name: string) {
		return name;
	}
	importGuide() {
		return { contents: "Registry", instructions: "Import packages" };
	}
	manifestEntry() {
		return {};
	}
	override indexFiles() {
		return [{ path: "index", contents: "packages" }];
	}
}

const details = { id: "fixture", version: "1", description: "In memory" };
const toolVersion = "test";
const bytes = new TextEncoder().encode("data");
function engine() {
	const download = vi.fn<Registry.Service["download"]>(() => Effect.succeed(bytes));
	const registry = vi.fn<() => Effect.Effect<Registry.Service>>(() =>
		Effect.succeed<Registry.Service>({
			kind: "fixture",
			candidates: () => ["https://registry.test/"],
			preflight: Effect.void,
			download,
			packument: (name) =>
				Effect.succeed({
					name,
					distTags: {},
					versions: {
						"1": {
							name,
							version: "1",
							metadata: {},
							edges: [],
							dists: [
								{
									tarball: "https://registry.test/file",
									filename: "pkg",
									hashes: [],
								},
							],
						},
					},
				}),
			metadata: () => Effect.succeed({ _tag: "Read", edges: [] }),
		}),
	);
	const rules = vi.fn<() => Rules>(() => new Rules());
	return { registry, download, rules, plugin: Plugin.make({ ...details, registry, rules }) };
}

type Input = Plugin.BundleInputs<{}>;
function inventory(input: Input, relativePath = "store/lock"): Inventory {
	const [first, ...rest] = input.requests;
	if (!first) throw new Error("Missing request");
	if (input.mode === "bundle") input.stage("file", bytes);
	return {
		registration: input.registration,
		requests: input.requests.map((request) => ({ ...request, targets: [] })),
		groups: [
			{
				id: "tree",
				prefixable: true,
				requestIds: [first.id, ...rest.map((r) => r.id)],
				files: [{ payloadId: "file", relativePath }],
			},
		],
		packages: [],
		payloads: [
			{
				id: "file",
				filename: "lock",
				source: { path: "lock" },
				hashes: [],
				placement: { _tag: "Fixed", groupId: "tree" },
			},
		],
		supportsManifestV2: false,
		guide: { contents: "Offline store", instructions: "Install from store/lock" },
	};
}

function managerHost(
	prepareBundle: Plugin.Manager<Input, never>["prepareBundle"],
	capabilities = ["plan"],
) {
	return Host.make({
		toolVersion,
		default: "store",
		plugins: [["store", Plugin.make<{}>({ ...details, capabilities, prepareBundle })]],
	});
}

const dry = { specs: ["demo"], dryRun: true, report: "files", layout: Layout.Dir } as const;
const storage = Layer.mergeAll(
	NodeFileSystem.layer,
	NodePath.layer,
	NodeCrypto.layerDigest,
	layerArchiver,
);
const temp = async (use: (dir: string) => Promise<void>) => {
	const dir = await mkdtemp(join(tmpdir(), "packall-host-"));
	try {
		await use(dir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
};

describe("host.bundle", () => {
	it("blocks every backend in a mixed request until the selected feature is approved", async () => {
		const stable = engine();
		const prepareBundle = vi.fn<(input: Input) => Promise<Inventory>>(async (input) =>
			inventory(input),
		);
		const store = Plugin.make({
			...details,
			capabilities: ["plan"],
			experimental: [{ id: "preview", capabilities: ["plan"] }],
			prepareBundle,
		});
		const host = Host.make({
			toolVersion,
			default: "npm",
			experimentalPolicy: "deny",
			plugins: [
				["npm", stable.plugin],
				["store", store, { aliases: ["uv"] }],
			],
		});
		const request = { ...dry, specs: ["one", "uv:two", "uv:three"] };
		expect(host.inspect(request).required).toEqual(["store:preview"]);
		const denied = await Effect.runPromise(Effect.flip(host.bundle(request)));
		expect(denied).toMatchObject({
			code: "policy",
			diagnostics: [{ feature: "store:preview" }],
		});
		expect(stable.registry).not.toHaveBeenCalled();
		expect(prepareBundle).not.toHaveBeenCalled();
		const approved = await Effect.runPromise(
			host.bundle({ ...request, experimental: ["uv:*"] }),
		);
		expect(approved.approved).toEqual(["store:preview"]);
		expect(approved.files.map((file) => file.path)).toEqual([
			"npm/one/pkg",
			"store/store/lock",
		]);
		expect(stable.registry).toHaveBeenCalledOnce();
		expect(stable.download).not.toHaveBeenCalled();
		expect(prepareBundle).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				mode: "plan",
				requests: [
					{ id: 1, spec: "two" },
					{ id: 2, spec: "three" },
				],
			}),
		);
	});

	it("keeps conditionally skipped engines out of policy and registry creation, except for a lock", async () => {
		const skipped = engine();
		const unused = engine();
		const host = Host.make({
			toolVersion,
			default: "one",
			experimentalPolicy: "deny",
			plugins: [
				["one", skipped.plugin, { experimental: true }],
				["two", unused.plugin],
			],
		});
		const request = {
			dryRun: true,
			specs: ["skip", { spec: "two:x", skipped: true }],
		} as const;
		expect((await Effect.runPromise(host.bundle(request))).skipped).toEqual([0, 1]);
		const lockfile = {
			format: "fixture",
			lockfileVersion: "1",
			path: "lock",
			packages: new Map(),
			roots: [],
			warnings: ["lock warning", "https://user:pass@registry.test/"],
			incomplete: [],
		};
		expect(
			(await Effect.runPromise(Effect.flip(host.bundle({ ...request, lockfile })))).code,
		).toBe("policy");
		expect(skipped.registry).not.toHaveBeenCalled();
		const result = await Effect.runPromise(
			host.bundle({ ...request, lockfile, experimental: ["one"] }),
		);
		expect(result.warnings.map((event) => event.message)).toEqual([
			"lock warning",
			"<redacted>",
		]);
		expect(skipped.registry).toHaveBeenCalledOnce();
		expect(unused.rules).not.toHaveBeenCalled();
		expect(unused.registry).not.toHaveBeenCalled();
	});

	it("recreates platform rules while sharing a registry only within the run", async () => {
		const source = engine();
		const host = Host.make({
			toolVersion,
			default: "app",
			plugins: [["app", source.plugin, { experimental: true }]],
		});
		const request = host.bundle({
			dryRun: true,
			specs: ["one"],
			replan: () => platformTargets([{ os: "linux" }]),
		});
		const result = await Effect.runPromise(request);
		expect(result.warnings).toHaveLength(1);
		expect(source.registry).toHaveBeenCalledOnce();
		expect(source.rules).toHaveBeenCalledTimes(2);
		expect(source.rules).toHaveBeenLastCalledWith(
			expect.objectContaining({
				harness: expect.objectContaining({ platforms: platformTargets([{ os: "linux" }]) }),
			}),
		);
		await Effect.runPromise(request);
		expect(source.registry).toHaveBeenCalledTimes(2);
	});

	it("writes a mixed engine v2 manifest with the host version", () =>
		temp(async (outDir) => {
			const host = Host.make({
				toolVersion,
				default: "a",
				plugins: [
					["a", engine().plugin],
					["b", engine().plugin],
				],
			});
			await Effect.runPromise(
				host
					.bundle({ specs: ["b:two", "one"], layout: Layout.Dir, outDir })
					.pipe(Effect.provide(storage)),
			);
			expect(
				JSON.parse(await readFile(join(outDir, "bundle-manifest.json"), "utf8")),
			).toMatchObject({
				manifestVersion: 2,
				requested: ["b:two", "one"],
				tool: { version: toolVersion },
				totals: { packages: 2, bytes: 8 },
			});
		}));

	it("writes staged files and indexes under separate registrations with a file report and import guide", () =>
		temp(async (outDir) => {
			const store = Plugin.make({
				...details,
				prepareBundle: (input) => Effect.succeed(inventory(input)),
			});
			const host = Host.make({
				toolVersion,
				default: "one",
				plugins: [
					["one", engine().plugin],
					["two", store],
				],
			});
			const run = host
				.bundle({
					specs: ["demo", "two:demo"],
					layout: Layout.Dir,
					report: "files",
					outDir,
				})
				.pipe(Effect.provide(storage));
			await Effect.runPromise(run);
			expect(await readFile(join(outDir, "one", "index"), "utf8")).toBe("packages");
			expect(await readFile(join(outDir, "two", "store", "lock"), "utf8")).toBe("data");
			expect(await readFile(join(outDir, "IMPORT.md"), "utf8")).toContain(
				"Install from store/lock",
			);
			const report = await readFile(join(outDir, "bundle-files.json"), "utf8");
			expect(report).not.toContain("registry.test");
			expect(JSON.parse(report)).toMatchObject({ files: [{ bytes: 4 }, { bytes: 4 }] });
			await writeFile(join(outDir, "two", "store", "lock"), "keep");
			expect((await Effect.runPromise(Effect.flip(run))).code).toBe("output");
			expect(await readFile(join(outDir, "two", "store", "lock"), "utf8")).toBe("keep");
		}));

	it("refuses incomplete v2 evidence before a final write", () =>
		temp(async (outDir) => {
			const prepare = vi.fn<(input: Input) => Promise<Inventory>>(async (input) =>
				inventory(input),
			);
			const host = managerHost(prepare);
			const run = host
				.bundle({ specs: ["demo"], report: "v2", outDir })
				.pipe(Effect.provide(storage));
			expect((await Effect.runPromise(Effect.flip(run))).code).toBe("inventory");
			expect(prepare).not.toHaveBeenCalled();
			expect(await readdir(outDir)).toEqual([]);
		}));

	it.each([Layout.Flat, Layout.PerSpec])("refuses %s for a fixed joint tree", async (layout) => {
		const host = managerHost(async (input) => inventory(input));
		expect((await Effect.runPromise(Effect.flip(host.bundle({ ...dry, layout })))).code).toBe(
			"inventory",
		);
	});

	it("writes one archive, silences late notices and does not cancel a completed manager", () =>
		temp(async (outDir) => {
			let retained: Input | undefined;
			const events: Host.BundleEvent[] = [];
			const host = managerHost(async (input) => {
				retained = input;
				return inventory(input);
			});
			const result = await Effect.runPromise(
				host
					.bundle({
						specs: ["demo"],
						outDir,
						report: "files",
						archiveName: "offline",
						onEvent: (event) => events.push(event),
					})
					.pipe(Effect.provide(storage)),
			);
			expect(retained?.signal.aborted).toBe(false);
			const count = events.length;
			retained?.emit({ kind: "progress", message: "late" });
			expect(events).toHaveLength(count);
			expect(events.at(-1)).toEqual({ kind: "result", report: result });
			const file = join(outDir, "offline.tgz");
			expect(result.artifacts).toEqual([file]);
			expect((await readFile(file)).byteLength).toBeGreaterThan(0);
		}));

	it("never uses a full install to answer a plan", async () => {
		const prepare = vi.fn<(input: Input) => Promise<Inventory>>(async (input) =>
			inventory(input),
		);
		const host = managerHost(prepare, []);
		expect((await Effect.runPromise(Effect.flip(host.bundle(dry)))).code).toBe(
			"planning_unsupported",
		);
		expect(prepare).not.toHaveBeenCalled();
	});

	it("redacts callback and generator notices, including secrets, and reports one result", async () => {
		const events: Host.BundleEvent[] = [];
		const plugin = Plugin.make({
			...details,
			settings: { token: Setting.String.pipe(Setting.secret) },
			capabilities: ["plan"],
			async *prepareBundle(input) {
				input.emit({ kind: "progress", message: "https://u:pass@test/path?secret" });
				yield { kind: "warning", message: "bad " + input.settings.token };
				return inventory(input);
			},
		});
		const host = Host.make({ toolVersion, default: "store", plugins: [["store", plugin]] });
		await Effect.runPromise(
			host.bundle({
				...dry,
				options: { store: { token: "hidden" } },
				onEvent: (event) => events.push(event),
			}),
		);
		expect(events.map((e) => e.kind)).toEqual(["progress", "warning", "result"]);
		expect(JSON.stringify(events)).not.toMatch(/pass|hidden|secret/);
	});

	it.each(["../escape", "IMPORT.md", "bundle-files.json", "/absolute", "C:/bad"])(
		"rejects %s even in a plan",
		async (relative) => {
			const host = managerHost(async (input) => inventory(input, relative));
			expect((await Effect.runPromise(Effect.flip(host.bundle(dry)))).code).toBe("inventory");
		},
	);

	it("rejects a forged request and an invalid notice", async () => {
		const wrong = managerHost(async (input) => ({
			...inventory(input),
			requests: [{ id: 1, spec: "demo", targets: [] }],
		}));
		expect((await Effect.runPromise(Effect.flip(wrong.bundle(dry)))).code).toBe("inventory");
		const malformed = managerHost(async (input) => {
			Reflect.apply(input.emit, undefined, [{ kind: "result", message: "forged" }]);
			return inventory(input);
		});
		expect((await Effect.runPromise(Effect.flip(malformed.bundle(dry)))).code).toBe("manager");
	});

	it("rejects an activated setting after decoding before any manager runs", async () => {
		const prepareBundle = vi.fn<() => never>(() => {
			throw new Error("manager ran");
		});
		const plugin = Plugin.make({
			...details,
			capabilities: ["plan"],
			prepareBundle,
			settings: {
				preview: Setting.Boolean.pipe(
					Setting.withSchema<boolean, boolean>({
						"~standard": {
							version: 1,
							vendor: "test",
							validate: () => ({ value: true }),
						},
					}),
				),
			},
			experimental: [{ id: "test", settings: ["preview"] }],
		});
		const host = Host.make({
			toolVersion,
			default: "app",
			experimentalPolicy: "deny",
			plugins: [["app", plugin]],
		});
		const request = { ...dry, options: { app: { preview: false } } };
		expect(host.inspect(request).blocked).toBe(false);
		expect((await Effect.runPromise(Effect.flip(host.bundle(request)))).code).toBe("policy");
		expect(prepareBundle).not.toHaveBeenCalled();
	});

	it("removes scoped staging after failed verification and leaves no output", () =>
		temp(async (directory) => {
			const host = managerHost(async (input) => {
				const value = inventory(input);
				const [payload] = value.payloads;
				if (!payload) throw new Error("Expected staged payload");
				return {
					...value,
					payloads: [
						{
							...payload,
							hashes: [{ algorithm: "sha256", encoding: "hex", digest: "00" }],
						},
					],
				};
			});
			const staged: string[] = [];
			const run = host
				.bundle({ specs: ["demo"], report: "files", outDir: join(directory, "out") })
				.pipe(
					Effect.updateService(FileSystem.FileSystem, (fs) => ({
						...fs,
						makeTempDirectoryScoped: (options) =>
							fs.makeTempDirectoryScoped({ ...options, directory }).pipe(
								Effect.tap((root) =>
									Effect.sync(() => {
										staged.push(root);
									}),
								),
							),
					})),
					Effect.provide(storage),
				);
			expect((await Effect.runPromise(Effect.flip(run))).code).toBe("output");
			expect(staged).toHaveLength(1);
			expect(await readdir(directory)).toEqual([]);
		}));

	it("reports a rejected promise once without its message or late notices", async () => {
		const events: Host.BundleEvent[] = [];
		let retained: Input | undefined;
		const host = managerHost(async (input) => {
			retained = input;
			input.emit({ kind: "warning", message: "first" });
			throw new Error("private");
		});
		const error = await Effect.runPromise(
			Effect.flip(host.bundle({ ...dry, onEvent: (event) => events.push(event) })),
		);
		retained?.emit({ kind: "progress", message: "late" });
		expect(events).toEqual([
			{ kind: "warning", message: "first", registration: "store" },
			{ kind: "error", error },
		]);
		expect(error.code).toBe("manager");
		expect(JSON.stringify(events)).not.toContain("private");
	});

	it("signals a cancelled promise and never hands its bytes to the writer", () =>
		temp(async (outDir) => {
			const controller = new AbortController();
			const events: Host.BundleEvent[] = [];
			const aborted = vi.fn<() => void>();
			const host = managerHost(async (input) => {
				const value = inventory(input);
				await new Promise<void>((resolve) => {
					input.signal.addEventListener(
						"abort",
						() => {
							aborted();
							resolve();
						},
						{ once: true },
					);
					controller.abort();
				});
				return value;
			});
			const run = host
				.bundle({
					specs: ["demo"],
					report: "files",
					outDir,
					onEvent: (event) => events.push(event),
				})
				.pipe(Effect.provide(storage));
			await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
				/interrupt/i,
			);
			expect(aborted).toHaveBeenCalledOnce();
			expect(events).toEqual([{ kind: "cancelled" }]);
			expect(await readdir(outDir)).toEqual([]);
		}));

	it("aborts an in-flight generator, closes it and discards its cancelled result", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const closed = vi.fn<() => void>();
		const host = managerHost(async function* (input) {
			try {
				yield { kind: "progress", message: "ready" };
				await new Promise<void>((resolve) => {
					input.signal.addEventListener("abort", () => resolve(), { once: true });
					controller.abort();
				});
				input.emit({ kind: "warning", message: "late" });
				return inventory(input);
			} finally {
				closed();
			}
		});
		const run = host.bundle({ ...dry, onEvent: (event) => events.push(event) });
		await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
			/interrupt/i,
		);
		expect(closed).toHaveBeenCalledOnce();
		expect(events.map((e) => e.kind)).toEqual(["progress", "cancelled"]);
	});
});
