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
	"a/",
])("rejects ambiguous or escaping path %j", (name) => {
	expect(() => checkRelative(name)).toThrow(OutputError);
});

it.each(["aux.txt", "dir/LPT1", "file.", "trailing ", "file:stream"])(
	"checks Windows-only restrictions on %s against the destination",
	(name) => {
		expect(() => checkRelative(name, false, true)).toThrow(OutputError);
		expect(() => checkRelative(name)).not.toThrow();
	},
);

it("refuses file versus directory conflicts in either order", () => {
	expect(() => checkDestinations(["a/b/c", "a/b"], false)).toThrow(OutputError);
	expect(() => checkDestinations(["a/b", "a/b/c"], false)).toThrow(OutputError);
});

const volume = (identity: (path: string) => string) => {
	const directories = new Set(["/home"]);
	const probes: string[] = [];
	const layer = Layer.mergeAll(
		Path.layer,
		FileSystem.layerNoop({
			exists: (path) => Effect.succeed(directories.has(identity(path))),
			makeTempDirectoryScoped: (options) =>
				Effect.acquireRelease(
					Effect.sync(() => {
						probes.push(options?.directory ?? "");
						return "/home/probe";
					}),
					() =>
						Effect.sync(() => {
							for (const dir of directories)
								if (dir.startsWith("/home/probe/")) directories.delete(dir);
						}),
				),
			makeDirectory: (path) =>
				Effect.sync(() => {
					directories.add(identity(path));
				}),
		}),
	);
	const check = (names: readonly string[]) =>
		Effect.runPromise(checkAliases("/home/missing/out", names).pipe(Effect.provide(layer)));
	return { check, probes, directories };
};

it.each([
	["Kit.whl", "kit.whl"],
	["é", "e\u0301"],
	["Store", "store/data"],
])(
	"checks %s and %s on the destination volume without creating the missing output",
	async (first, second) => {
		const sensitive = volume((path) => path);
		const aliasing = volume((path) => path.normalize().toLowerCase());
		await sensitive.check([first, second]);
		await expect(aliasing.check([first, second])).rejects.toThrow(OutputError);
		for (const target of [sensitive, aliasing]) {
			expect(target.probes).toEqual(["/home"]);
			expect([...target.directories]).toEqual(["/home"]);
		}
	},
);

it("makes no probe for unrelated names", async () => {
	const target = volume((path) => path);
	await target.check(["kit/a.whl", "kit/b.whl"]);
	expect(target.probes).toEqual([]);
});

it("removes the private probe when interrupted", async () => {
	let active = false;
	await Effect.runPromise(
		Effect.gen(function* () {
			const started = yield* Deferred.make<void>();
			const layer = FileSystem.layerNoop({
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
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
