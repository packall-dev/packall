import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vitest";

import {
	Layout,
	platformTargets,
	Registries,
	makeProgressCollector,
	Progress,
} from "@packall/core";
import type { Inventory, ProgressEvent } from "@packall/core";
import { Host } from "@packall/host";
import { Plugin, Setting } from "@packall/plugin";
import {
	details,
	toolVersion,
	dry,
	engine,
	inventory,
	managerHost,
	Rules,
	storage,
	temp,
} from "./execution-fixtures.js";
import type { Input } from "./execution-fixtures.js";

const emptyLock = () => ({
	format: "fixture",
	lockfileVersion: "1",
	path: "lock",
	packages: new Map(),
	roots: [],
	warnings: [],
	incomplete: [],
});

const invalidSnapshotEdge = {
	name: "demo",
	version: "1",
	requirement: "1",
	optional: false,
	label: "prod",
	metadata: {},
	snapshot: 42,
};
const invalidSnapshotTrees = [
	{ ...emptyLock(), snapshots: {} },
	{ ...emptyLock(), snapshots: new Map([["demo", {}]]) },
	{ ...emptyLock(), snapshots: new Map([["demo", [invalidSnapshotEdge]]]) },
	{ ...emptyLock(), roots: [invalidSnapshotEdge] },
];

describe("host.bundle", () => {
	it.each([false, true])(
		"rejects conflicting manifest options before download (registrations reversed: %s)",
		(reverse) =>
			temp(async (outDir) => {
				const left = engine();
				const right = engine();
				left.rules.mockReturnValue(
					Object.assign(new Rules(), {
						manifestOptions: () => ({ platforms: "all" }),
					}),
				);
				right.rules.mockReturnValue(
					Object.assign(new Rules(), {
						manifestOptions: () => ({ platforms: "linux" }),
					}),
				);
				const plugins = [
					["left", left.plugin],
					["right", right.plugin],
				] as const;
				const host = Host.make({
					toolVersion,
					default: "left",
					plugins: reverse ? plugins.toReversed() : plugins,
				});
				const specs = ["one", "right:two"];
				const effect = host
					.bundle({
						specs: reverse ? specs.toReversed() : specs,
						layout: Layout.Dir,
						outDir,
					})
					.pipe(Effect.provide(storage));
				expect((await Effect.runPromise(Effect.flip(effect))).code).toBe("output");
				expect(left.download).not.toHaveBeenCalled();
				expect(right.download).not.toHaveBeenCalled();
				expect(await readdir(outDir)).toEqual([]);
			}),
	);

	it.each(["host:preview", "store"])(
		"keeps getter-backed policy inputs for %s across both passes",
		async (gate) => {
			const prepareBundle = vi.fn<(input: Input) => Promise<Inventory>>(async (input) =>
				inventory(input),
			);
			const plugin = Plugin.make({ ...details, capabilities: ["plan"], prepareBundle });
			const host = Host.make({
				toolVersion,
				default: "store",
				experimentalFeatures: ["preview"],
				plugins: [["store", plugin, { experimental: gate === "store" }]],
			});
			const replan = vi.fn<() => ReturnType<typeof platformTargets>>(() =>
				platformTargets([{ os: "linux" }]),
			);
			class Request {
				readonly specs = ["pkg"];
				readonly dryRun = true;
				readonly report = "files";
				readonly replan = replan;
				#approvals: string[] = [];
				approve() {
					this.#approvals = [gate];
				}
				revoke() {
					this.#approvals = [];
				}
				get experimental() {
					return this.#approvals;
				}
				get experimentalPolicy() {
					return "deny" as const;
				}
				get hostFeatures() {
					return gate === "host:preview" ? ["preview"] : [];
				}
				get harness() {
					return {
						get retries() {
							return 0;
						},
					};
				}
			}
			const request = new Request();
			expect(host.inspect(request).blocked).toBe(true);
			const result = await Effect.runPromise(Effect.result(host.bundle(request)));
			expect(result).toMatchObject({ _tag: "Failure", failure: { code: "policy" } });
			expect(prepareBundle).not.toHaveBeenCalled();
			expect(replan).not.toHaveBeenCalled();

			request.approve();
			expect(host.inspect(request).blocked).toBe(false);
			const report = await Effect.runPromise(host.bundle(request));
			expect(report.approved).toEqual([gate]);
			expect(replan).toHaveBeenCalledOnce();
			expect(prepareBundle.mock.calls.map(([input]) => input.harness.retries)).toEqual([
				0, 0,
			]);

			replan.mockImplementationOnce(() => {
				request.revoke();
				return platformTargets([{ os: "linux" }]);
			});
			const secondPass = await Effect.runPromise(Effect.flip(host.bundle(request)));
			expect(secondPass.code).toBe("policy");
			expect(prepareBundle).toHaveBeenCalledTimes(3);
		},
	);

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
		const replan = vi.fn<() => undefined>(() => undefined);
		const write = { ...request, dryRun: false, outDir: "unused", replan } as const;
		expect(host.inspect(write)).toMatchObject({ blocked: true, required: ["store:preview"] });
		expect(
			(await Effect.runPromise(Effect.flip(host.bundle(write)).pipe(Effect.provide(storage))))
				.code,
		).toBe("policy");
		expect(replan).not.toHaveBeenCalled();
		expect(prepareBundle).not.toHaveBeenCalled();
		expect(stable.registry).not.toHaveBeenCalled();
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
			...emptyLock(),
			warnings: ["lock warning", "https://user:pass@registry.test/"],
		};
		const locked = { ...request, specs: [{ spec: "demo", skipped: true }] as const, lockfile };
		const calls = skipped.rules.mock.calls.length;
		expect(host.inspect(locked)).toMatchObject({ blocked: true, required: ["one"] });
		expect(skipped.rules).toHaveBeenCalledTimes(calls);
		expect((await Effect.runPromise(Effect.flip(host.bundle(locked)))).code).toBe("policy");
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

	it("passes a parsed lock only to the selected registration's rules", async () => {
		const other = engine();
		const owner = engine();
		other.rules.mockReturnValue(
			Object.defineProperty(new Rules(), "lockSelection", {
				get: () => {
					throw new Error("Unexpected selection access");
				},
			}),
		);
		const host = Host.make({
			toolVersion,
			default: "one",
			plugins: [
				["one", other.plugin],
				["two", owner.plugin, { aliases: ["second"] }],
			],
		});
		const lockfile = emptyLock();
		const tree = vi.fn<() => Plugin.LockSelection["tree"]>(() => ({
			...lockfile,
			warnings: ["selected"],
		}));
		const selected = Object.assign(new Rules(), {
			lockSelection: {
				get tree() {
					return tree();
				},
				warnings: ["https://user:secret@registry.test/"],
			},
		});
		owner.rules.mockReturnValue(selected);
		const result = await Effect.runPromise(
			host.bundle({ ...dry, ecosystem: "second", specs: ["one:demo"], lockfile }),
		);
		expect(result.warnings.map((event) => event.message)).toEqual(["<redacted>", "selected"]);
		expect(tree).toHaveBeenCalledOnce();
		expect(owner.rules).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lockfile }));
		for (const hook of [other.rules, other.registry, owner.registry]) {
			expect(hook).toHaveBeenCalledExactlyOnceWith(
				expect.not.objectContaining({ lockfile: expect.anything() }),
			);
		}
		expect(
			(await Effect.runPromise(host.bundle({ ...dry, ecosystem: "second" }))).warnings,
		).toEqual([]);
	});

	it.each([
		{ lockSelection: null },
		{ lockSelection: {} },
		{ lockSelection: { tree: { ...emptyLock(), roots: [{}] } } },
		{ lockSelection: { tree: emptyLock(), warnings: [42] } },
		...invalidSnapshotTrees.map((tree) => ({ lockSelection: { tree } })),
	])(
		"rejects malformed lock selection $lockSelection before opening a registry",
		async ({ lockSelection }) => {
			const source = engine();
			const lockfile = emptyLock();
			const host = Host.make({
				toolVersion,
				default: "one",
				plugins: [["one", source.plugin]],
			});
			source.rules.mockReturnValueOnce(Object.assign(new Rules(), { lockSelection }));
			const failure = await Effect.runPromise(Effect.flip(host.bundle({ ...dry, lockfile })));
			expect(failure).toMatchObject({ code: "input", registration: "one" });
			expect(source.registry).not.toHaveBeenCalled();
		},
	);

	it("rejects malformed parsed locks before starting either backend", () =>
		temp(async (outDir) => {
			const source = engine();
			const prepareBundle = vi.fn<(input: Input) => Effect.Effect<Inventory>>((input) =>
				Effect.succeed(inventory(input)),
			);
			const store = Plugin.make({ ...details, prepareBundle });
			const host = Host.make({
				toolVersion,
				default: "one",
				plugins: [
					["one", source.plugin],
					["store", store],
				],
			});
			const base = emptyLock();
			const locks = [
				{},
				{ ...base, roots: [{}] },
				{ ...base, packages: new Map([["x", {}]]) },
				{ ...base, warnings: [42] },
				...invalidSnapshotTrees,
			];
			await Promise.all(
				locks.map(async (lockfile) => {
					const request = {
						specs: ["demo", "store:demo"],
						outDir,
						report: "files" as const,
						lockfile,
					};
					// @ts-expect-error JavaScript callers can pass malformed lockfile values.
					const run = host.bundle(request).pipe(Effect.provide(storage));
					expect((await Effect.runPromise(Effect.flip(run))).code).toBe("input");
				}),
			);
			expect(prepareBundle).not.toHaveBeenCalled();
			expect(source.registry).not.toHaveBeenCalled();
			expect(await readdir(outDir)).toEqual([]);
		}));

	it("reports redacted registry warnings once to both the caller's Progress and the host", async () => {
		const source = engine();
		const plugin = Plugin.make({
			...details,
			settings: { token: Setting.String.pipe(Setting.secret) },
			rules: source.rules,
			registry: () =>
				Effect.gen(function* () {
					const progress = yield* Progress;
					yield* progress.emit({ _tag: "Warning", message: "starting" });
					yield* progress.emit({
						_tag: "Warning",
						message: "https://user:secret@registry.test/",
					});
					yield* progress.emit({ _tag: "Warning", message: "token is confidential-key" });
					const retry = {
						_tag: "DownloadRetrying",
						path: "extra metadata",
						ecosystem: "one",
						name: "pkg",
						version: "1",
						label: "pkg@1",
						attempt: 1,
						reason: "confidential-key",
					} as const;
					yield* progress.emit(retry);
					return yield* source.registry();
				}),
		});
		const host = Host.make({ toolVersion, default: "one", plugins: [["one", plugin]] });
		const collector = await Effect.runPromise(makeProgressCollector);
		const events: Host.BundleEvent[] = [];
		const report = await Effect.runPromise(
			host
				.bundle({
					...dry,
					options: { one: { token: "confidential-key" } },
					onEvent: (event) => events.push(event),
					replan: () => platformTargets([{ os: "linux", cpu: "x64" }]),
				})
				.pipe(Effect.provide(collector.layer)),
		);
		const messages = ["starting", "<redacted>", "<redacted>"];
		const warnings = messages.map((message) => ({
			kind: "warning",
			registration: "one",
			message,
		}));
		expect(events.filter((event) => event.kind === "warning")).toEqual(warnings);
		expect(report.warnings).toEqual(warnings);
		expect(await Effect.runPromise(collector.events)).toEqual([
			...messages.map((message) => ({ _tag: "Warning", message })),
			{
				_tag: "DownloadRetrying",
				ecosystem: "one",
				name: "pkg",
				version: "1",
				label: "pkg@1",
				attempt: 1,
				reason: "<redacted>",
			},
		]);
		expect(source.registry).toHaveBeenCalledOnce();
	});

	it("projects extended registry progress by tag before forwarding it", async () => {
		const source = engine();
		const pkg = { ecosystem: "one", name: "demo", version: "1", label: "demo@1" };
		const plain: ProgressEvent[] = [
			{ _tag: "PhaseStarted", phase: "resolve", total: 3 },
			{ _tag: "PhaseStarted", phase: "measure" },
			{ _tag: "PhaseCompleted", phase: "resolve" },
			{ _tag: "PackageResolved", ...pkg, resolvedCount: 2, pendingCount: 1 },
			{ _tag: "DownloadStarted", ...pkg },
			{ _tag: "DownloadCompleted", ...pkg, bytes: 10, completedCount: 1, totalCount: 2 },
			{ _tag: "DownloadRetrying", ...pkg, attempt: 1, reason: "retry" },
			{ _tag: "ArchiveStarted", path: "bundle", entryCount: 1 },
			{ _tag: "ArchiveCompleted", path: "bundle", bytes: 10 },
			{ _tag: "Warning", message: "notice" },
		];
		const extended = plain.map((event) => ({
			path: "extra",
			phase: "archive",
			extra: "custom",
			...event,
		}));
		const plugin = Plugin.make({
			...details,
			rules: source.rules,
			registry: () =>
				Effect.gen(function* () {
					const progress = yield* Progress;
					for (const event of [...plain, ...extended]) yield* progress.emit(event);
					return yield* source.registry();
				}),
		});
		const host = Host.make({ toolVersion, default: "one", plugins: [["one", plugin]] });
		const collector = await Effect.runPromise(makeProgressCollector);
		const events: Host.BundleEvent[] = [];
		await Effect.runPromise(
			host
				.bundle({ ...dry, onEvent: (event) => events.push(event) })
				.pipe(Effect.provide(collector.layer)),
		);
		expect.soft(await Effect.runPromise(collector.events)).toStrictEqual([...plain, ...plain]);
		expect
			.soft(events.slice(plain.length, 2 * plain.length))
			.toStrictEqual(events.slice(0, plain.length));
	});

	it("reports optional registry progress without a caller-provided sink", async () => {
		const source = engine();
		const plugin = Plugin.make({
			...details,
			rules: source.rules,
			registry: () =>
				Effect.gen(function* () {
					const progress = yield* Effect.serviceOption(Progress);
					if (progress._tag === "Some")
						yield* progress.value.emit({ _tag: "Warning", message: "starting" });
					return yield* source.registry();
				}),
		});
		const host = Host.make({ toolVersion, default: "one", plugins: [["one", plugin]] });
		expect((await Effect.runPromise(host.bundle(dry))).warnings).toEqual([
			{ kind: "warning", registration: "one", message: "starting" },
		]);
	});

	it("keeps caller-provided registries visible to a plugin", async () => {
		const source = engine();
		const provided = await Effect.runPromise(source.registry());
		const plugin = Plugin.make({
			...details,
			rules: source.rules,
			registry: () =>
				Effect.gen(function* () {
					const registry = (yield* Registries).of("lookup");
					if (!registry) throw new Error("Expected supplied registry");
					return registry;
				}),
		});
		const host = Host.make({ toolVersion, default: "app", plugins: [["app", plugin]] });
		const result = await Effect.runPromise(
			host.bundle(dry).pipe(Effect.provideService(Registries, { of: () => provided })),
		);
		expect(result.files).toHaveLength(1);
	});

	it.each([
		{ preview: [], settled: ["settled"] },
		{ preview: ["preview"], settled: ["settled"] },
		{ preview: ["same"], settled: ["same"] },
		{ preview: ["preview", "same"], settled: ["same", "settled"] },
		{ preview: ["preview"], settled: [] },
	])(
		"reports lock warnings once from $preview to $settled across a replan",
		async ({ preview, settled }) => {
			const source = engine();
			const plugin = Plugin.make({
				...details,
				harness: ["platforms"],
				registry: source.registry,
				rules: ({ harness, lockfile }) => {
					if (!lockfile) throw new Error("Expected a lock");
					const warnings = harness.platforms._tag === "All" ? preview : settled;
					return Object.assign(source.rules(), {
						lockSelection: { tree: lockfile, warnings },
					});
				},
			});
			const host = Host.make({ toolVersion, default: "one", plugins: [["one", plugin]] });
			const events: Host.BundleEvent[] = [];
			const report = await Effect.runPromise(
				host.bundle({
					...dry,
					lockfile: emptyLock(),
					onEvent: (event) => events.push(event),
					replan: (first) => {
						expect(first.warnings.map((event) => event.message)).toEqual(preview);
						return platformTargets([{ os: "linux", cpu: "x64" }]);
					},
				}),
			);
			expect
				.soft(
					events
						.filter((event) => event.kind === "warning")
						.map((event) => event.message),
				)
				.toEqual([...new Set([...preview, ...settled])]);
			expect.soft(report.warnings.map((event) => event.message)).toEqual(settled);
			expect(source.rules).toHaveBeenCalledTimes(2);
			expect(source.registry).toHaveBeenCalledOnce();
		},
	);

	it("keeps only settled manager warnings after replanning", async () => {
		const host = managerHost(async (input) => {
			input.emit({ kind: "warning", message: input.harness.platforms._tag });
			return inventory(input);
		});
		const result = await Effect.runPromise(
			host.bundle({ ...dry, replan: () => platformTargets([{ os: "linux" }]) }),
		);
		expect(result.warnings.map((event) => event.message)).toEqual(["Targets"]);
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

	it.each([
		{ kind: "missing", hashes: [], verified: false },
		{
			kind: "unsupported",
			hashes: [{ algorithm: "unknown", encoding: "hex", digest: "private-digest" }],
			verified: false,
		},
		{
			kind: "matching",
			hashes: [
				{
					algorithm: "sha256",
					encoding: "hex",
					digest: "3a6eb0790f39ac87c94f3856b2dd2c5d110e6811602261a9a923d3bb23adc8b7",
				},
			],
			verified: true,
		},
	] as const)("reports a $kind manager checksum consistently", ({ hashes, verified }) =>
		temp(async (outDir) => {
			const host = managerHost(async (input) => inventory(input, "store/lock", hashes));
			const events: Host.BundleEvent[] = [];
			const report = await Effect.runPromise(
				host
					.bundle({
						specs: ["demo"],
						outDir,
						layout: Layout.Dir,
						report: "files",
						onEvent: (event) => events.push(event),
					})
					.pipe(Effect.provide(storage)),
			);
			expect(await readFile(join(outDir, "store", "lock"), "utf8")).toBe("data");
			const written = await readFile(join(outDir, "bundle-files.json"), "utf8");
			expect(JSON.parse(written)).toMatchObject({ files: [{ verified }] });
			expect(report.warnings).toHaveLength(verified ? 0 : 1);
			expect(events.filter((event) => event.kind === "warning")).toEqual(report.warnings);
			const warning = expect.stringContaining("could not be verified");
			expect(report.warnings.map((w) => w.message)).toEqual(verified ? [] : [warning]);
			expect(JSON.stringify({ events, written })).not.toContain("private-digest");
		}),
	);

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
});
