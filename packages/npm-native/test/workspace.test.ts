import { join } from "node:path";

import { NodePath } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { copyPnpmWorkspace } from "../src/workspace.js";

it.effect("stages the pnpm workspace text it checked when the file changes after the read", () => {
	const checked = "packages: [packages/*]\n";
	const source = join("project", "pnpm-workspace.yaml");
	const target = join("scratch", "pnpm-workspace.yaml");
	const files = new Map([[source, checked]]);
	const read = (file: string) => files.get(file) ?? "";
	const fs = FileSystem.layerNoop({
		exists: (file) => Effect.succeed(files.has(file)),
		readFileString: (file) =>
			Effect.sync(() => {
				const text = read(file);
				files.set(file, "pnpmfile: hooks.cjs\n");
				return text;
			}),
		copyFile: (from, to) => Effect.sync(() => void files.set(to, read(from))),
		writeFileString: (file, text) => Effect.sync(() => void files.set(file, text)),
	});
	return Effect.gen(function* () {
		yield* copyPnpmWorkspace("project", "scratch");
		expect(files.get(source)).toBe("pnpmfile: hooks.cjs\n");
		expect(files.get(target)).toBe(checked);
	}).pipe(Effect.provide(Layer.mergeAll(fs, NodePath.layer)));
});
