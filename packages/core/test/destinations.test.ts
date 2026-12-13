import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { expect, it } from "vitest";

import {
	checkAliases,
	checkDestinations,
	checkOutputTree,
	checkRelative,
	checkStagedFiles,
} from "../src/destinations.js";
import { OutputError } from "../src/errors.js";

it.each([
	"",
	".",
	"..",
	"a/../b",
	"a/./b",
	"a//b",
	"/root",
	"C:/abs",
	"C:rel",
	"a\\b",
	"\\\\share\\file",
	"a\0b",
	"a\u0085b",
	"a\ud800b",
	"a/",
])("rejects ambiguous or escaping path %j", (name) => {
	expect(() => checkRelative(name)).toThrow(OutputError);
});

it.each([
	"aux.txt",
	"dir/LPT1",
	"CoN .whl",
	"prn",
	"NUL.txt",
	"COM9",
	"com¹.tgz",
	"Lpt²",
	"COM³",
	"ConIn$",
	"CONOUT$.txt",
	"file.",
	"trailing ",
	"file:stream",
])("checks Windows-only restrictions on %s against the destination", (name) => {
	expect(() => checkRelative(name, false, true)).toThrow(OutputError);
	expect(() => checkRelative(name)).not.toThrow();
});

it.each(["config", "prn-data", "COM0", "com10", "lpt¹a", "conin", "conout$extra"])(
	"allows %s on Windows when only a prefix looks like a device",
	(name) => {
		expect(() => checkRelative(name, false, true)).not.toThrow();
	},
);

it("refuses file versus directory conflicts in either order", () => {
	expect(() => checkDestinations(["a/b/c", "a/b"], false)).toThrow(OutputError);
	expect(() => checkDestinations(["a/b", "a/b/c"], false)).toThrow(OutputError);
});

const directoryInfo = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(tmpdir())).pipe(
	Effect.provide(NodeServices.layer),
);

const volume = (identity: (path: string) => string, existing = ["/home"]) => {
	const directories = new Set(existing);
	const probes: string[] = [];
	const layer = Layer.mergeAll(
		Path.layer,
		FileSystem.layerNoop({
			stat: () => directoryInfo,
			realPath: (path) => Effect.succeed(path),
			readDirectory: () => Effect.succeed([]),
			exists: (path) => Effect.succeed(directories.has(identity(path))),
			makeTempDirectoryScoped: (options) =>
				Effect.acquireRelease(
					Effect.sync(() => {
						const parent = options?.directory ?? "";
						probes.push(parent);
						return parent + "/probe-" + probes.length;
					}),
					(scratch) =>
						Effect.sync(() => {
							for (const dir of directories)
								if (dir.startsWith(scratch + "/")) directories.delete(dir);
						}),
				),
			makeDirectory: (path) =>
				Effect.sync(() => {
					directories.add(identity(path));
				}),
		}),
	);
	const check = (names: readonly string[], directory = "/home/missing/out") =>
		Effect.runPromise(
			checkOutputTree(directory, names).pipe(
				Effect.andThen(checkAliases(directory, names)),
				Effect.provide(layer),
			),
		);
	return { check, probes, directories };
};

it.each([
	["Kit.whl", "kit.whl"],
	["ß.whl", "ẞ.whl"],
	["ᾀ.whl", "ᾈ.whl"],
	["kit.whl", "ki\u200bt.whl"],
	["ᾳ\u0308.whl", "α\u0308ι.whl"],
	["é", "e\u0301"],
	["Store", "store/data"],
])(
	"checks %s and %s on the destination volume without creating the missing output",
	async (first, second) => {
		const sensitive = volume((path) => path);
		const aliasing = volume((path) =>
			path
				.replaceAll("\u200b", "")
				.replaceAll("ᾳ\u0308", "α\u0308ι")
				.normalize()
				.toLowerCase(),
		);
		await sensitive.check([first, second]);
		await expect(aliasing.check([first, second])).rejects.toThrow(OutputError);
		for (const target of [sensitive, aliasing]) {
			expect(target.probes).toEqual(["/home"]);
			expect([...target.directories]).toEqual(["/home"]);
		}
	},
);

it.each(["simple/demo", "simple/demo/new"])(
	"probes the nearest existing directory for %s on a mixed filesystem",
	async (parent) => {
		const existing = ["/out", "/out/simple", "/out/simple/demo"];
		const child = "/out/simple/demo";
		const names = [parent + "/Demo.whl", parent + "/demo.whl"];
		const insensitiveChild = volume(
			(name) => (name.startsWith(child + "/") ? name.toLowerCase() : name),
			existing,
		);
		const sensitiveChild = volume(
			(name) => (name.startsWith(child + "/") ? name : name.toLowerCase()),
			existing,
		);
		await expect(insensitiveChild.check(names, "/out")).rejects.toThrow(OutputError);
		await sensitiveChild.check(names, "/out");
		for (const target of [insensitiveChild, sensitiveChild]) {
			expect(target.probes).toEqual([child]);
			expect([...target.directories]).toEqual(existing);
		}
	},
);

it("checks composed expansions even when the volume ignores format characters", async () => {
	const names = ["ᾳ\u0308\u200b.whl", "αι\u0308.whl"];
	const sensitive = volume((name) => name);
	const aliasing = volume((name) => name.replaceAll("\u200b", "").toUpperCase().toLowerCase());
	await sensitive.check(names);
	await expect(aliasing.check(names)).rejects.toThrow(OutputError);
	expect(sensitive.probes).toEqual(["/home"]);
});

it("compares differently spelled parents before checking their children", async () => {
	const existing = ["/out", "/out/simple"];
	const aliasing = volume((name) => name.toLowerCase(), existing);
	const sensitive = volume((name) => name, existing);
	const paths = ["simple/Demo/a.whl", "simple/demo/a.whl"];
	await expect(aliasing.check(paths, "/out")).rejects.toThrow(OutputError);
	await sensitive.check(paths, "/out");
	for (const target of [aliasing, sensitive]) {
		expect(target.probes).toEqual(["/out/simple"]);
		expect([...target.directories]).toEqual(existing);
	}
});

it("covers both Greek iota expansions without probing the same spelling twice", async () => {
	const sensitive = volume((name) => name);
	const uppercasing = volume((name) => name.toUpperCase().toLowerCase());
	const names = ["ᾳ\u0308", "αι\u0308", "α\u0308ι"];
	await sensitive.check(names);
	await expect(uppercasing.check(names.slice(0, 2))).rejects.toThrow(OutputError);
});

it("makes no probe for unrelated names", async () => {
	const target = volume((path) => path);
	await target.check(["kit/a.whl", "kit/b.whl"]);
	expect(target.probes).toEqual([]);
});

it("inspects a broken POSIX root without its trailing slash and preserves /", async () => {
	const noop = FileSystem.makeNoop({});
	const layer = Layer.mergeAll(
		Path.layer,
		FileSystem.layerNoop({
			exists: (name) => Effect.succeed(name === "/"),
			stat: () => directoryInfo,
			lstat: (name) => {
				if (name === "/") return directoryInfo;
				if (name === "/broken")
					return Effect.map(directoryInfo, (info) => ({
						...info,
						type: "SymbolicLink" as const,
					}));
				return noop.lstat(name);
			},
		}),
	);
	const check = (dir: string, name: string) =>
		Effect.runPromise(checkOutputTree(dir, [name]).pipe(Effect.provide(layer)));
	await check("/", "missing");
	await expect(check("/", "broken")).rejects.toThrow(OutputError);
	await expect(check("/broken///", "file")).rejects.toThrow(OutputError);
});

it.each([
	["Wheel.whl", "wheel.whl"],
	["ki\u200bt.whl", "kit.whl"],
	["e\u0301", "é"],
])(
	"checks a listed %s for a dangling link before writing %s without lstat",
	async (listed, requested) => {
		const check = (directory: string, name: string, live = false) => {
			const layer = Layer.mergeAll(
				Path.layer,
				FileSystem.layerNoop({
					stat: () => directoryInfo,
					realPath: (file) => Effect.succeed(file),
					exists: (file) =>
						Effect.succeed(file === "/home" || (live && file === "/home/" + listed)),
					readDirectory: () => Effect.succeed([listed]),
				}),
			);
			return Effect.runPromise(
				checkOutputTree(directory, [name]).pipe(Effect.provide(layer)),
			);
		};
		await expect(check("/home", requested)).rejects.toThrow(OutputError);
		await expect(check("/home", requested + "/child")).rejects.toThrow(OutputError);
		await expect(check("/home/" + requested + "/new", "file")).rejects.toThrow(OutputError);
		await check("/home", requested, true);
		await check("/home/" + requested, "file", true);
		await check("/home", "unrelated");
	},
);

it("removes the private probe when interrupted", async () => {
	let active = false;
	await Effect.runPromise(
		Effect.gen(function* () {
			const started = yield* Deferred.make<void>();
			const layer = FileSystem.layerNoop({
				stat: () => directoryInfo,
				exists: (path) => Effect.succeed(path === "/out"),
				makeTempDirectoryScoped: () =>
					Effect.acquireRelease(
						Effect.sync(() => {
							active = true;
							return "/out/probe";
						}),
						() =>
							Effect.sync(() => {
								active = false;
							}),
					),
				makeDirectory: () =>
					Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
			});
			const fiber = yield* checkAliases("/out", ["a", "A"]).pipe(
				Effect.provide(Layer.mergeAll(Path.layer, layer)),
				Effect.forkChild,
			);
			yield* Deferred.await(started);
			expect(active).toBe(true);
			yield* Fiber.interrupt(fiber);
		}),
	);
	expect(active).toBe(false);
});

it("checks live and dangling links without lstat", async () => {
	const dir = mkdtempSync(join(tmpdir(), "packall-fallback-"));
	try {
		const out = join(dir, "out");
		const outside = join(dir, "outside");
		mkdirSync(out);
		mkdirSync(outside);
		writeFileSync(join(out, "plain"), "data");
		symlinkSync(outside, join(out, "live"), "junction");
		symlinkSync(join(dir, "absent"), join(out, "broken"), "junction");
		const check = (relative: string, ...subdirectories: string[]) =>
			Effect.runPromise(
				Effect.gen(function* () {
					const fs = yield* FileSystem.FileSystem;
					return yield* checkOutputTree(join(out, ...subdirectories), [relative]).pipe(
						Effect.provideService(
							FileSystem.FileSystem,
							FileSystem.makeNoop({
								exists: fs.exists,
								stat: fs.stat,
								realPath: fs.realPath,
								readDirectory: fs.readDirectory,
							}),
						),
					);
				}).pipe(Effect.provide(NodeServices.layer)),
			);
		await check("plain");
		await check("new/file");
		await expect(check("live/file")).rejects.toThrow(OutputError);
		await expect(check("broken/file")).rejects.toThrow(OutputError);
		await expect(check("file", "broken", "new")).rejects.toThrow(OutputError);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("requires a confined regular file of the measured length, including through parent directories", async () => {
	const dir = mkdtempSync(join(tmpdir(), "packall-stage-"));
	try {
		const stage = join(dir, "stage");
		const outside = join(dir, "outside");
		mkdirSync(stage);
		mkdirSync(outside);
		writeFileSync(join(stage, "file"), "data");
		writeFileSync(join(outside, "file"), "data");
		symlinkSync(outside, join(stage, "redirect"), "junction");
		const check = (name: string, bytes = 4) =>
			Effect.runPromise(
				checkStagedFiles(stage, [
					{ path: join(stage, name), bytes, verification: { _tag: "Skipped" } },
				]).pipe(Effect.provide(NodeServices.layer)),
			);
		await check("file");
		await expect(check("file", 3)).rejects.toThrow(OutputError);
		await expect(check("../outside/file")).rejects.toThrow(OutputError);
		await expect(check("redirect/file")).rejects.toThrow(OutputError);
		mkdirSync(join(stage, "empty"));
		await expect(check("empty", 0)).rejects.toThrow(OutputError);
		symlinkSync(join(dir, "absent"), join(stage, "broken"), "junction");
		await expect(check("broken")).rejects.toThrow(OutputError);
		await expect(check("absent")).rejects.toThrow(OutputError);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
