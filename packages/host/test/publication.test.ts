import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { systemError } from "effect/PlatformError";
import { describe, expect, it, vi } from "vitest";

import { Layout } from "@packall/core";
import type { Inventory } from "@packall/core";
import { Host } from "@packall/host";
import { Plugin } from "@packall/plugin";
import {
	details,
	toolVersion,
	dry,
	engine,
	inventory,
	managerHost,
	storage,
	temp,
} from "./execution-fixtures.js";
import type { Input } from "./execution-fixtures.js";

describe("host.bundle publication", () => {
	it.each(["v2", "files"] as const)("refuses %s when the payload lookup fails", (report) =>
		temp(async (outDir) => {
			const source = engine();
			const host = Host.make({
				toolVersion,
				default: "app",
				plugins: [["app", source.plugin]],
			});
			const target = join(outDir, "demo");
			await writeFile(target, "keep");
			const lookup = vi.fn<FileSystem.FileSystem["exists"]>(() =>
				Effect.fail(
					systemError({
						_tag: "PermissionDenied",
						module: "FileSystem",
						method: "exists",
					}),
				),
			);
			const run = host
				.bundle({
					specs: ["demo"],
					outDir,
					layout: Layout.Flat,
					report,
					overwrite: "fail",
				})
				.pipe(
					Effect.updateService(FileSystem.FileSystem, (fs) => ({
						...fs,
						exists: (file) => (file === target ? lookup(file) : fs.exists(file)),
					})),
					Effect.provide(storage),
				);
			expect((await Effect.runPromise(Effect.flip(run))).code).toBe("output");
			expect(lookup).toHaveBeenCalledOnce();
			expect(source.download).not.toHaveBeenCalled();
			expect(await readdir(outDir)).toEqual(["demo"]);
			expect(await readFile(target, "utf8")).toBe("keep");
		}),
	);

	it.each([
		["files", "bundle-manifest.json", Layout.Dir],
		["v2", "bundle-files.json", Layout.Flat],
	] as const)("keeps %s output separate from an existing %s", (report, other, layout) =>
		temp(async (outDir) => {
			const source = engine();
			const host = Host.make({
				toolVersion,
				default: "app",
				plugins: [["app", source.plugin]],
			});
			const run = (dir: string, overwrite: "fail" | "replace") =>
				host
					.bundle({
						specs: ["demo"],
						layout,
						outDir: dir,
						report,
						overwrite,
					})
					.pipe(Effect.provide(storage));
			await writeFile(join(outDir, "other.json"), "keep");
			await Effect.runPromise(run(outDir, "fail"));
			expect(await readFile(join(outDir, "other.json"), "utf8")).toBe("keep");
			expect(source.download).toHaveBeenCalledOnce();
			const target = join(outDir, "other-format");
			await mkdir(target);
			await writeFile(join(target, other), "original");
			const attempt = (overwrite: "fail" | "replace") =>
				Effect.runPromise(Effect.flip(run(target, overwrite)));
			expect((await attempt("fail")).code).toBe("output");
			expect((await attempt("replace")).code).toBe("output");
			expect(source.download).toHaveBeenCalledOnce();
			expect(await readdir(target)).toEqual([other]);
			expect(await readFile(join(target, other), "utf8")).toBe("original");
		}),
	);

	it.each([
		{ layout: Layout.Flat, file: "demo", contents: "data" },
		{ layout: Layout.Dir, file: "index", contents: "packages" },
	])("checks the v2 $layout destination $file before downloading", ({ layout, file, contents }) =>
		temp(async (outDir) => {
			const source = engine();
			const host = Host.make({
				toolVersion,
				default: "app",
				plugins: [["app", source.plugin]],
			});
			const target = join(outDir, file);
			await writeFile(target, "keep");
			const run = (overwrite: "fail" | "replace") =>
				host
					.bundle({
						specs: ["demo"],
						outDir,
						layout,
						overwrite,
					})
					.pipe(Effect.provide(storage));
			expect((await Effect.runPromise(Effect.flip(run("fail")))).code).toBe("output");
			expect(source.download).not.toHaveBeenCalled();
			expect(await readdir(outDir)).toEqual([file]);
			expect(await readFile(target, "utf8")).toBe("keep");
			await Effect.runPromise(run("replace"));
			expect(source.download).toHaveBeenCalledOnce();
			expect(await readFile(target, "utf8")).toBe(contents);
		}),
	);

	it.each([undefined, "mirror"])("captures the producer %s for both reports", (toolName) =>
		temp(async (outDir) => {
			const config = {
				toolName,
				toolVersion: "4.2.1",
				default: "app",
				plugins: [["app", engine().plugin]] as const,
			};
			const host = Host.make(config);
			config.toolName = "later";
			config.toolVersion = "5.0.0";
			const name = toolName ?? "packall";
			const publish = async (report: "v2" | "files") => {
				const dir = join(outDir, report);
				await Effect.runPromise(
					host
						.bundle({ specs: ["demo"], layout: Layout.Dir, report, outDir: dir })
						.pipe(Effect.provide(storage)),
				);
				expect(await readFile(join(dir, "IMPORT.md"), "utf8")).toContain(
					` by ${name} 4.2.1.`,
				);
				return dir;
			};
			const manifest = await publish("v2");
			expect(
				JSON.parse(await readFile(join(manifest, "bundle-manifest.json"), "utf8")).tool,
			).toEqual({ name, version: "4.2.1" });
			const files = await publish("files");
			expect(JSON.parse(await readFile(join(files, "bundle-files.json"), "utf8"))).toEqual({
				toolVersion: "4.2.1",
				files: expect.any(Array),
			});
		}),
	);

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
			await writeFile(join(outDir, "bundle-manifest.json"), "unrelated");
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
			expect(await readFile(join(outDir, "bundle-manifest.json"), "utf8")).toBe("unrelated");
		}));

	it.each([
		"../escape",
		"IMPORT.md",
		"bundle-files.json",
		"bundle-manifest.json",
		"/absolute",
		"C:/bad",
	])("rejects %s even in a plan", async (relative) => {
		const host = managerHost(async (input) => inventory(input, relative));
		expect((await Effect.runPromise(Effect.flip(host.bundle(dry)))).code).toBe("inventory");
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
});
