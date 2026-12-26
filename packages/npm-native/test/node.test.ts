import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { ManagerRunner } from "@packall/npm-native";
import { layerManagerRunner } from "@packall/npm-native/node";
import type { Manager } from "../src/manager.js";
import { fakeNpm, windows } from "./fake-npm.js";

const lock = (cwd: string, args: readonly string[] = [], manager: Manager = "npm") =>
	Effect.flatMap(ManagerRunner, (runner) =>
		runner.lock({ manager, cwd, args, signal: new AbortController().signal }),
	);

layer(Layer.merge(NodeServices.layer, layerManagerRunner))("layerManagerRunner", (it) => {
	it.effect.each([
		["npm error code ETARGET", "ETARGET"],
		["npm ERR! code E404", "E404"],
		[" ERR_PNPM_FETCH_404  GET https://registry.invalid/odd: Not Found", "ERR_PNPM_FETCH_404"],
		["Error: ERR_PNPM_NO_MATCHING_VERSION", "ERR_PNPM_NO_MATCHING_VERSION"],
		['error: No version matching "9" found for specifier "odd"', "No version matching"],
		["error: GET https://registry.invalid/odd - 403", "403"],
		["error: ConnectionRefused downloading package manifest odd", "ConnectionRefused"],
	] as const)("reports the code in %j", ([line, code]) =>
		Effect.gen(function* () {
			const cwd = yield* fakeNpm(3, ["starting", line, "npm error code ELATER"]);
			const { message } = yield* Effect.flip(lock(cwd));
			expect(message).toContain(`npm exited with code 3 and reported ${code}. `);
		}),
	);

	it.effect.each([
		"Authorization: Bearer SENTINEL",
		"_authToken=SENTINEL",
		"SENTINEL",
		"npm error code ETARGET SENTINEL",
		"x".repeat(9000) + "SENTINEL",
	])("reports only the exit code after %j", (line) =>
		Effect.gen(function* () {
			const { message } = yield* Effect.flip(lock(yield* fakeNpm(3, [line])));
			expect(message).toContain("npm exited with code 3. ");
			expect(message).not.toContain("SENTINEL");
		}),
	);

	it.effect("succeeds when the manager exits cleanly", () =>
		Effect.gen(function* () {
			yield* lock(yield* fakeNpm(0, ["npm warn deprecated"]));
		}),
	);

	it.effect("disables scripts before arguments that could consume the flag", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const cwd = yield* fakeNpm(0);
			yield* lock(cwd, ["--workspace"]);
			const args = yield* fs.readFileString(join(cwd, "args.txt"));
			expect(args).toContain("--ignore-scripts --workspace");
		}),
	);

	it.effect("pins pnpm's lockfile to the working directory", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const cwd = yield* fakeNpm(0, [], "pnpm");
			yield* lock(cwd, [], "pnpm");
			const args = yield* fs.readFileString(join(cwd, "args.txt"));
			expect(args.trim().split(" ")).toContain("--lockfile-dir=.");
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
