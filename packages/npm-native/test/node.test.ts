import { delimiter, join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, layer, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { ManagerRunner } from "@packall/npm-native";
import { layerManagerRunner } from "@packall/npm-native/node";

const windows = process.platform === "win32";

/** Puts an `npm` on PATH that prints `lines` to stderr and exits with `code`. */
const fakeNpm = (code: number, lines: readonly string[] = []) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const dir = yield* fs.makeTempDirectoryScoped({ prefix: "packall-test-" });
		const script = windows
			? ["@echo off", ...lines.map((line) => `echo ${line}>&2`), `exit /b ${code}`]
			: ["#!/bin/sh", ...lines.map((line) => `echo '${line}' >&2`), `exit ${code}`];
		const file = join(dir, windows ? "npm.cmd" : "npm");
		yield* fs.writeFileString(file, script.join(windows ? "\r\n" : "\n"), { mode: 0o755 });
		yield* Effect.acquireRelease(
			Effect.sync(() => vi.stubEnv("PATH", dir + delimiter + process.env.PATH)),
			() => Effect.sync(() => vi.unstubAllEnvs()),
		);
		return dir;
	});

const lock = (cwd: string, args: readonly string[] = []) =>
	Effect.flatMap(ManagerRunner, (runner) =>
		runner.lock({ manager: "npm", cwd, args, signal: new AbortController().signal }),
	);

layer(Layer.merge(NodeServices.layer, layerManagerRunner))("layerManagerRunner", (it) => {
	it.effect("reports the exit code and output without credentials", () =>
		Effect.gen(function* () {
			const cwd = yield* fakeNpm(3, [
				"npm error code ETARGET",
				"//registry.invalid/:_authToken=synthetic",
			]);
			const { message } = yield* Effect.flip(lock(cwd));
			expect(message).toContain("npm exited with code 3");
			expect(message).toContain("npm error code ETARGET");
			expect(message).not.toContain("synthetic");
		}),
	);

	it.effect("succeeds when the manager exits cleanly", () =>
		Effect.gen(function* () {
			yield* lock(yield* fakeNpm(0, ["npm warn deprecated"]));
		}),
	);

	if (windows)
		it.effect("names the characters a Windows shim cannot take", () =>
			Effect.gen(function* () {
				const { message } = yield* Effect.flip(
					lock(yield* fakeNpm(0), ["--registry=a%2f"]),
				);
				expect(message).toContain("arg entries cannot contain");
			}),
		);
});
