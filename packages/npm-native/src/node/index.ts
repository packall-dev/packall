import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Inventory } from "@packall/core";
import { Plugin } from "@packall/plugin";
import manifest from "../../package.json" with { type: "json" };
import { nativeSettings } from "../index.js";
import { install } from "./install.js";
import { project } from "./project.js";

type Input = Plugin.BundleInputs<typeof nativeSettings>;

function roots(input: Input) {
	const dependencies = new Map<string, string>();
	for (const { spec } of input.requests) {
		const match =
			/^([a-z0-9][a-z0-9._-]*)@((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(spec);
		if (!match?.[1] || !match[2] || dependencies.has(match[1])) {
			const message =
				"Use distinct unscoped package names with exact versions, such as is-odd@3.0.1.";
			input.emit({ kind: "warning", message });
			throw new Error(message);
		}
		dependencies.set(match[1], match[2]);
	}
	return dependencies;
}

async function* prepareBundle(input: Input): AsyncGenerator<Plugin.Notice, Inventory> {
	if (input.mode === "plan") throw new Error("Planning is unsupported");
	const {
		signal,
		settings: { manager },
	} = input;
	const requested = roots(input);
	yield { kind: "progress", message: `Installing with ${manager}` };
	signal.throwIfAborted();
	const cwd = await mkdtemp(join(tmpdir(), "packall-npm-"));
	try {
		await writeFile(
			join(cwd, "package.json"),
			JSON.stringify({ private: true, dependencies: Object.fromEntries(requested) }),
			{ signal },
		);
		try {
			await install(manager, cwd, signal);
		} catch (error) {
			signal.throwIfAborted();
			input.emit({
				kind: "warning",
				message: `Could not run ${manager} install. Check that ${manager} is on PATH and can reach the registry.`,
			});
			throw error;
		}
		return await project(input, join(cwd, "node_modules"), requested);
	} finally {
		await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
	}
}

/**
 * Register as experimental and request the files report. Runs the selected manager on PATH.
 * @since next
 */
export const npmNativePlugin: ReturnType<typeof Plugin.make<typeof nativeSettings>> = Plugin.make({
	id: "npm-native",
	version: manifest.version,
	description: "Prepare a local npm project with npm, pnpm or Bun.",
	settings: nativeSettings,
	prepareBundle,
});
