import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vitest";

import { Layout } from "@packall/core";
import type { Inventory } from "@packall/core";
import { Host } from "@packall/host";
import { Plugin, Setting } from "@packall/plugin";
import {
	details,
	toolVersion,
	dry,
	engine,
	inventory,
	Rules,
	storage,
	temp,
} from "./execution-fixtures.js";
import type { Input } from "./execution-fixtures.js";

const credentials = [
	"//registry.test/:_authToken=mockNpmToken",
	"//registry.test/:_auth=mockAuth",
	"//registry.test/:_password=mockPassword",
	"//registry.test/team/:_authToken =\n  mockWrapped",
	"//registry.test/team/:_pass\n  word=mockWrapped",
];

const wrappedUrls = ["//", "git+ssh://", "https://"].flatMap((prefix) => {
	const address = prefix + "user:mockBoundary@registry.test/path?token=mock#mock";
	return Array.from(
		{ length: address.length - 1 },
		(_, i) => address.slice(0, i + 1) + "\n  " + address.slice(i + 1),
	);
});

describe("host.bundle redaction", () => {
	it.each(["constructor", "toString"])("permits an omitted secret named %s", async (name) => {
		const plugin = Plugin.make({
			...details,
			capabilities: ["plan"],
			settings: { [name]: Setting.String.pipe(Setting.secret) },
			prepareBundle: async (input) => inventory(input),
		});
		const host = Host.make({ toolVersion, default: "store", plugins: [["store", plugin]] });
		expect((await Effect.runPromise(host.bundle(dry))).files).toHaveLength(1);
	});

	it("keeps credential keys out of notices and guides without blocking fixed manifest keys", () =>
		temp(async (outDir) => {
			const api = Setting.String.pipe(
				Setting.withSchema<string, Record<string, boolean>>({
					"~standard": {
						version: 1,
						vendor: "fixture",
						validate: () => ({ value: { "mock-Secret": true, name: true } }),
					},
				}),
				Setting.secret,
			);
			const store = Plugin.make({
				...details,
				settings: { api },
				async prepareBundle(input) {
					const message = "key=" + Object.keys(input.settings.api ?? {})[0] + ".";
					input.emit({ kind: "warning", message });
					return {
						...inventory(input),
						guide: { contents: message, instructions: message },
					};
				},
			});
			const source = engine();
			let publishKey = false;
			const app = Plugin.make({
				...details,
				settings: { api },
				registry: source.registry,
				rules({ settings }) {
					const key = Object.keys(settings.api ?? {})[0];
					return new (class extends Rules {
						override manifestOptions() {
							return publishKey && key ? { [key]: "value" } : {};
						}
					})();
				},
			});
			const host = Host.make({
				toolVersion,
				default: "app",
				plugins: [
					["app", app],
					["store", store],
				],
			});
			const events: Host.BundleEvent[] = [];
			const options = { api: JSON.stringify({ "mock-Secret": true, name: true }) };
			const report = await Effect.runPromise(
				host
					.bundle({
						specs: ["store:demo"],
						layout: Layout.Dir,
						report: "files",
						outDir: join(outDir, "store"),
						options: { store: options },
						onEvent: (event) => events.push(event),
					})
					.pipe(Effect.provide(storage)),
			);
			const guide = await readFile(join(outDir, "store", "IMPORT.md"), "utf8");
			expect(guide).toContain("<redacted>");
			expect(report.warnings[0]?.message).toBe("<redacted>");
			expect(JSON.stringify({ events, report, guide })).not.toContain("mock-Secret");
			await Effect.runPromise(
				host
					.bundle({
						specs: ["demo"],
						layout: Layout.Dir,
						outDir: join(outDir, "app"),
						options: { app: options },
					})
					.pipe(Effect.provide(storage)),
			);
			const written = await readFile(join(outDir, "app", "bundle-manifest.json"), "utf8");
			expect(JSON.parse(written)).toMatchObject({ packages: [{ name: "demo" }] });
			publishKey = true;
			const dynamic = host
				.bundle({
					specs: ["demo"],
					layout: Layout.Dir,
					outDir: join(outDir, "dynamic"),
					options: { app: options },
				})
				.pipe(Effect.provide(storage));
			expect((await Effect.runPromise(Effect.flip(dynamic))).code).toBe("output");
			expect(await readdir(outDir)).not.toContain("dynamic");
		}));

	it.each(["a-b", "!ab", "ab!", ".+.", "a_a"])(
		"masks literal short secrets with punctuation in notices and the written guide (%s)",
		(token) =>
			temp(async (outDir) => {
				const plugin = Plugin.make({
					...details,
					settings: { token: Setting.String.pipe(Setting.secret) },
					async *prepareBundle(input) {
						const message = "token=" + input.settings.token + ".";
						input.emit({ kind: "progress", message });
						yield {
							kind: "warning",
							message: "embedded" + token + "suffix, " + message,
						};
						return {
							...inventory(input),
							guide: { contents: message, instructions: "install " + message },
						};
					},
				});
				const host = Host.make({
					toolVersion,
					default: "store",
					plugins: [["store", plugin]],
				});
				const events: Host.BundleEvent[] = [];
				const report = await Effect.runPromise(
					host
						.bundle({
							specs: ["demo"],
							layout: Layout.Dir,
							report: "files",
							outDir,
							options: { store: { token } },
							onEvent: (event) => events.push(event),
						})
						.pipe(Effect.provide(storage)),
				);
				const guide = await readFile(join(outDir, "IMPORT.md"), "utf8");
				expect(guide).toContain("<redacted>");
				expect(events[0]).toMatchObject({ kind: "progress", message: "<redacted>" });
				expect(report.warnings[0]).toMatchObject({ message: "<redacted>" });
				expect(JSON.stringify({ events, report, guide })).not.toContain(token);
			}),
	);

	it.each(["zxq", "1"])(
		"checks a registry filename independently of its safe placement (%s)",
		(token) =>
			temp(async (outDir) => {
				const source = engine(token);
				const plugin = Plugin.make({
					...details,
					settings: { token: Setting.String.pipe(Setting.secret) },
					rules: source.rules,
					registry: source.registry,
				});
				const host = Host.make({ toolVersion, default: "app", plugins: [["app", plugin]] });
				const run = (secret: string) =>
					host
						.bundle({
							specs: ["foo"],
							layout: Layout.Dir,
							outDir,
							options: { app: { token: secret } },
						})
						.pipe(Effect.provide(storage));
				expect((await Effect.runPromise(Effect.flip(run(token)))).code).toBe("output");
				expect(await readdir(outDir)).toEqual([]);
				await Effect.runPromise(run("unrelated"));
				const written = await readFile(join(outDir, "bundle-manifest.json"), "utf8");
				expect(JSON.parse(written)).toMatchObject({
					packages: [{ version: "1", files: [{ filename: token, path: "foo/pkg" }] }],
				});
			}),
	);

	it.each([
		"layout",
		"platformThreshold",
		"allVersions",
		"includePrerelease",
		"integrityVerified",
	])("rejects a plugin override of %s before publishing the first v2 archive", (field) =>
		temp(async (outDir) => {
			const source = engine();
			const options = vi.fn<() => void>();
			const plugin = Plugin.make({
				...details,
				registry: source.registry,
				rules: () =>
					new (class extends Rules {
						override manifestOptions() {
							options();
							return options.mock.calls.length === 2
								? { [field]: [{ value: "invalid" }] }
								: { platforms: "all" };
						}
					})(),
			});
			const host = Host.make({
				toolVersion,
				default: "registry",
				plugins: [["registry", plugin]],
			});
			const effect = host
				.bundle({ specs: ["one", "two"], layout: Layout.PerSpec, outDir })
				.pipe(Effect.provide(storage));
			expect((await Effect.runPromise(Effect.flip(effect))).code).toBe("output");
			expect(options).toHaveBeenCalledTimes(2);
			expect(await readdir(outDir)).toEqual([]);
		}),
	);

	it.each(["layout", "custom", "platforms"])(
		"checks nested plugin data in %s before merging a second engine's options",
		(field) =>
			temp(async (outDir) => {
				const source = engine();
				const plugin = Plugin.make({
					...details,
					settings: { token: Setting.String.pipe(Setting.secret) },
					registry: source.registry,
					rules: ({ settings }) =>
						new (class extends Rules {
							override manifestOptions() {
								return settings.token
									? { [field]: [{ value: settings.token }] }
									: { platforms: "all" };
							}
						})(),
				});
				const other = Plugin.make({
					...details,
					registry: engine().registry,
					rules: () =>
						new (class extends Rules {
							override manifestOptions() {
								return { platforms: "all" };
							}
						})(),
				});
				const host = Host.make({
					toolVersion,
					default: "app",
					plugins: [
						["app", plugin],
						["other", other],
					],
				});
				const run = (token?: string) =>
					host
						.bundle({
							specs: ["one", "other:two"],
							layout: Layout.Dir,
							outDir,
							options: { app: token ? { token } : {} },
						})
						.pipe(Effect.provide(storage));
				expect((await Effect.runPromise(Effect.flip(run("private-token")))).code).toBe(
					"output",
				);
				expect(await readdir(outDir)).toEqual([]);
				await Effect.runPromise(run());
				const written = await readFile(join(outDir, "bundle-manifest.json"), "utf8");
				expect(JSON.parse(written)).toMatchObject({
					options: { layout: Layout.Dir, platforms: "all" },
				});
			}),
	);

	it("redacts lock warnings in the written v2 manifest, events and report", () =>
		temp(async (outDir) => {
			const host = Host.make({
				toolVersion,
				default: "app",
				plugins: [["app", engine().plugin]],
			});
			const sensitive = [
				...wrappedUrls,
				...credentials,
				"registry https://username:password@registry.test/path?token=test",
				"fetch //user:mockPassword@registry.test/?token=network-secret",
				"fetch //user:mock Password@registry.test/file",
				"fetch //user:mock%20Password@registry.test/file",
				"fetch //registry.test/pkg?token=mockQuery",
				"fetch //registry.test/pkg#mockFragment",
				"fetch //registry.test/pkg?token=mockBoth#hidden",
				"git+ssh://\nuser:mockGit@registry.test/pkg?token=mockGit",
				"//\nuser:mockBoundary@registry.test",
				"fetch //\n  user:mockBoundary@registry.test/path?token=mock",
				"fetch git+ssh://\r\n    user:mockGit@registry.test/path",
				"fetch // user:mockBoundary@registry.test",
				"fetch /\n /registry.test/pkg#mockBoundary",
			];
			const lockfile = {
				format: "fixture",
				lockfileVersion: "1",
				path: "lock",
				packages: new Map(),
				roots: [],
				warnings: ["lock warning", ...sensitive],
				incomplete: [],
			};
			const events: Host.BundleEvent[] = [];
			const report = await Effect.runPromise(
				host
					.bundle({
						specs: ["demo"],
						outDir,
						lockfile,
						layout: Layout.Dir,
						onEvent: (event) => events.push(event),
					})
					.pipe(Effect.provide(storage)),
			);
			const written = await readFile(join(outDir, "bundle-manifest.json"), "utf8");
			const expected = ["lock warning", ...sensitive.map(() => "<redacted>")];
			expect(JSON.parse(written)).toMatchObject({ warnings: expected });
			expect(report.warnings.map((event) => event.message).slice(0, expected.length)).toEqual(
				expected,
			);
			expect(events.filter((event) => event.kind === "warning")).toEqual(report.warnings);
			expect(JSON.stringify({ events, report, written })).not.toMatch(
				/username|password|token=test|mock|network-secret|hidden/,
			);
			expect(lockfile.warnings).toEqual(["lock warning", ...sensitive]);
		}));

	it("keeps Markdown commands on separate lines and masks secret guide text", () =>
		temp(async (outDir) => {
			const instructions = "# Import\n\n    cd store\n    tool install --offline\n\n\tcheck";
			const after = "## Check\n\n    tool verify --offline\n    tool list";
			const comments =
				"Use // for comments.\n\n    // offline only\n    //\n    install()\n\n    sed 's/^prefix//g' lock > offline\n    tool read offline";
			const urls = [
				"git+ssh://\nuser:mockGit@registry.test/pkg?token=mockGit",
				"//\nuser:mockBoundary@registry.test",
				...wrappedUrls,
				...credentials,
				"// user:mockBoundary@registry.test",
				"//\r\n  user:mockBoundary\r\n  @registry.test",
				"fetch /\n/registry.test/pkg?token=mockBoundary",
				"//\nregistry.test/pkg#mockBoundary",
				"https://user:pass@registry.test/",
				"https://user:\nmockPassword@registry.test/path?token=hidden",
				"https://user:\nmockPassword\n@registry.test/path?token=hidden",
				"https://registry.test/pkg?token=\nmockWrappedQuery",
				"//registry.test/pkg#\r\n  mockWrappedFragment",
				"//registry.test/pkg?token=mockFirst\nmockSecond\nmockThird",
			];
			const plugin = Plugin.make({
				...details,
				settings: { token: Setting.String.pipe(Setting.secret) },
				async prepareBundle(input) {
					return {
						...inventory(input),
						guide: {
							contents: "Store",
							instructions: [
								instructions,
								comments,
								input.settings.token,
								...urls,
								after,
							].join("\n\n"),
						},
					};
				},
			});
			const host = Host.make({ toolVersion, default: "store", plugins: [["store", plugin]] });
			await Effect.runPromise(
				host
					.bundle({
						specs: ["demo"],
						outDir,
						layout: Layout.Dir,
						report: "files",
						options: { store: { token: "private-token\nsecond-token\rthird-token" } },
					})
					.pipe(Effect.provide(storage)),
			);
			const guide = await readFile(join(outDir, "IMPORT.md"), "utf8");
			expect(guide).toContain(instructions);
			expect(guide).toContain(comments);
			expect(guide).toContain(after);
			expect(guide).toContain("<redacted>");
			expect(guide).not.toMatch(
				/private-token|second-token|third-token|user:pass|mock|hidden/,
			);
		}));

	it.each([
		["v2", "path"],
		["files", "path"],
		["v2", "index"],
		["files", "index"],
		["v2", "guide"],
		["files", "guide"],
		["v2", "options"],
		["v2", "short options"],
		["v2", "short path"],
		["files", "short path"],
	] as const)(
		"rejects secret-bearing %s engine %s before publishing any archive",
		(report, scenario) =>
			temp(async (outDir) => {
				const source = engine();
				const field = scenario.replace("short ", "");
				const options = vi.fn<() => void>();
				const plugin = Plugin.make({
					...details,
					settings: { token: Setting.String.pipe(Setting.secret) },
					registry: source.registry,
					rules({ settings }) {
						const token = settings.token ?? "";
						return new (class extends Rules {
							override treePath(name: string) {
								return field === "path" && name === "two"
									? name + "/" + token
									: super.treePath(name);
							}
							override indexFiles() {
								return [
									{ path: "index", contents: field === "index" ? token : "safe" },
								];
							}
							override importGuide() {
								return {
									contents: "Import",
									instructions: field === "guide" ? "use " + token : "safe",
								};
							}
							override manifestOptions() {
								options();
								return {
									option:
										field === "options" && options.mock.calls.length === 2
											? "token=" + token + "."
											: "safe",
								};
							}
						})();
					},
				});
				const host = Host.make({ toolVersion, default: "app", plugins: [["app", plugin]] });
				const token = scenario.startsWith("short ")
					? "a-b"
					: field === "options"
						? 'escaped"token\\private'
						: "private-token";
				const run = host
					.bundle({
						specs: ["one", "two"],
						layout: Layout.PerSpec,
						report,
						outDir,
						options: { app: { token } },
					})
					.pipe(Effect.provide(storage));
				expect((await Effect.runPromise(Effect.flip(run))).code).toMatch(
					/inventory|output/,
				);
				expect(field !== "options" || options.mock.calls.length === 2).toBe(true);
				expect(await readdir(outDir)).toEqual([]);
			}),
	);

	it.each(["1", "a", "true", "12", "ata"])(
		"accepts ordinary metadata alongside a short secret %s",
		(token) =>
			temp(async (outDir) => {
				vi.useFakeTimers({ toFake: ["Date"] });
				vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));
				try {
					const source = engine();
					const plugin = Plugin.make({
						...details,
						settings: { token: Setting.String.pipe(Setting.secret) },
						rules: source.rules,
						registry: source.registry,
					});
					const host = Host.make({
						toolVersion,
						default: "app",
						plugins: [["app", plugin]],
					});
					const report = await Effect.runPromise(
						host
							.bundle({
								specs: ["data"],
								layout: Layout.Dir,
								outDir,
								options: { app: { token } },
							})
							.pipe(Effect.provide(storage)),
					);
					expect(report.files[0]?.path).toBe("data/pkg");
					const written = await readFile(join(outDir, "bundle-manifest.json"), "utf8");
					expect(JSON.parse(written)).toMatchObject({
						createdAt: "2026-12-14T10:00:00.000Z",
						roots: [{ versions: ["1"] }],
						packages: [
							{ version: "1", files: [{ filename: "pkg", path: "data/pkg" }] },
						],
					});
					expect(await readFile(join(outDir, "data", "pkg"), "utf8")).toBe("data");
				} finally {
					vi.useRealTimers();
				}
			}),
	);

	it("protects structured decoded secrets in notices and the written guide", () =>
		temp(async (outDir) => {
			const token = "private-token";
			const api = Setting.String.pipe(
				Setting.withSchema<string, { token: string }>({
					"~standard": {
						version: 1,
						vendor: "fixture",
						validate: () => ({ value: { token } }),
					},
				}),
				Setting.secret,
			);
			const plugin = Plugin.make({
				...details,
				settings: { api },
				async prepareBundle(input) {
					const message = "value: " + input.settings.api?.token;
					input.emit({ kind: "warning", message });
					return {
						...inventory(input),
						guide: { contents: message, instructions: message },
					};
				},
			});
			const host = Host.make({ toolVersion, default: "app", plugins: [["app", plugin]] });
			const events: Host.BundleEvent[] = [];
			const report = await Effect.runPromise(
				host
					.bundle({
						specs: ["demo"],
						layout: Layout.Dir,
						report: "files",
						outDir,
						options: { app: { api: JSON.stringify({ token }) } },
						onEvent: (event) => events.push(event),
					})
					.pipe(Effect.provide(storage)),
			);
			const guide = await readFile(join(outDir, "IMPORT.md"), "utf8");
			expect(JSON.stringify({ events, report, guide })).not.toContain(token);
			expect(guide).toContain("<redacted>");
		}));

	it("rejects secret accessors, cycles and Array subclasses before a manager runs", async () => {
		const get = vi.fn<() => string>(() => "hidden");
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		class Lookup extends Array<string> {
			get credential() {
				return get();
			}
		}
		const values = [
			Object.defineProperty({}, "token", { get, enumerable: true }),
			cyclic,
			new Lookup(),
		];
		await Promise.all(
			values.map(async (value) => {
				const api = Setting.String.pipe(
					Setting.withSchema<string, object>({
						"~standard": { version: 1, vendor: "fixture", validate: () => ({ value }) },
					}),
					Setting.secret,
				);
				const prepareBundle = vi.fn<(input: Input) => Effect.Effect<Inventory>>((input) =>
					Effect.succeed(inventory(input)),
				);
				const plugin = Plugin.make({
					...details,
					capabilities: ["plan"],
					settings: { api },
					prepareBundle,
				});
				const host = Host.make({ toolVersion, default: "app", plugins: [["app", plugin]] });
				const run = host.bundle({ ...dry, options: { app: { api: "serialized" } } });
				expect((await Effect.runPromise(Effect.flip(run))).code).toBe("settings");
				expect(get).not.toHaveBeenCalled();
				expect(prepareBundle).not.toHaveBeenCalled();
			}),
		);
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
});
