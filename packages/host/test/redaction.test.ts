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

describe("host.bundle redaction", () => {
	it("redacts lock warnings in the written v2 manifest, events and report", () =>
		temp(async (outDir) => {
			const host = Host.make({
				toolVersion,
				default: "app",
				plugins: [["app", engine().plugin]],
			});
			const warning = "registry https://username:password@registry.test/path?token=test";
			const lockfile = {
				format: "fixture",
				lockfileVersion: "1",
				path: "lock",
				packages: new Map(),
				roots: [],
				warnings: ["lock warning", warning],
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
			expect(JSON.parse(written)).toMatchObject({ warnings: ["lock warning", "<redacted>"] });
			expect(report.warnings.map((event) => event.message)).toContain("<redacted>");
			expect(JSON.stringify({ events, report, written })).not.toMatch(
				/username|password|token=test/,
			);
			expect(lockfile.warnings).toEqual(["lock warning", warning]);
		}));

	it("keeps Markdown commands on separate lines and masks secret guide text", () =>
		temp(async (outDir) => {
			const instructions = "# Import\n\n    cd store\n    tool install --offline\n\n\tcheck";
			const plugin = Plugin.make({
				...details,
				settings: { token: Setting.String.pipe(Setting.secret) },
				async prepareBundle(input) {
					return {
						...inventory(input),
						guide: {
							contents: "Store",
							instructions:
								instructions +
								"\n" +
								input.settings.token +
								"\nhttps://user:pass@registry.test/",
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
			expect(guide).toContain("<redacted>");
			expect(guide).not.toMatch(/private-token|second-token|third-token|user:pass/);
		}));

	it.each([
		["v2", "path"],
		["files", "path"],
		["v2", "index"],
		["files", "index"],
		["v2", "guide"],
		["files", "guide"],
		["v2", "options"],
	] as const)(
		"rejects secret-bearing %s engine %s before publishing any archive",
		(report, field) =>
			temp(async (outDir) => {
				const source = engine();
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
											? token
											: "safe",
								};
							}
						})();
					},
				});
				const host = Host.make({ toolVersion, default: "app", plugins: [["app", plugin]] });
				const token = field === "options" ? 'escaped"token\\private' : "private-token";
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

	it.each(["1", "a", "true"])("accepts ordinary metadata alongside a short secret %s", (token) =>
		temp(async (outDir) => {
			const source = engine();
			const plugin = Plugin.make({
				...details,
				settings: { token: Setting.String.pipe(Setting.secret) },
				rules: source.rules,
				registry: source.registry,
			});
			const host = Host.make({ toolVersion, default: "app", plugins: [["app", plugin]] });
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
			expect(await readFile(join(outDir, "data", "pkg"), "utf8")).toBe("data");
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

	it("rejects secret accessors and cycles before a manager runs", async () => {
		const get = vi.fn<() => string>(() => "hidden");
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		const values = [Object.defineProperty({}, "token", { get, enumerable: true }), cyclic];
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
