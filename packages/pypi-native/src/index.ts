import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { Plugin, Setting } from "@packall/plugin";
import manifest from "../package.json" with { type: "json" };

/** @since next */
export const nativeSettings = {
	tool: Setting.String.pipe(
		Setting.withSchema(Schema.Literals(["pip", "uv"])),
		Setting.withDefault("pip"),
		Setting.withDescription("Resolve wheels with pip or uv."),
	),
};
type Inputs = Plugin.BundleInputs<typeof nativeSettings>;

/**
 * Prepare the complete wheel set in the workspace's wheels directory.
 * Finish all writes before returning or completing interruption cleanup.
 * @since next
 */
export class ManagerRunner extends Context.Service<
	ManagerRunner,
	{
		readonly prepare: (request: {
			readonly tool: Inputs["settings"]["tool"];
			readonly workspace: string;
			readonly specs: readonly string[];
			readonly warn: (message: string) => void;
		}) => Effect.Effect<void, Error, FileSystem.FileSystem | Path.Path>;
	}
>()("@packall/pypi-native/ManagerRunner") {}

const isPin = Schema.is(
	Schema.String.check(
		Schema.isPattern(/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?==[0-9]+(?:\.[0-9]+)*$/i),
	),
);

function prepareBundle(input: Inputs) {
	const { signal } = input;
	// A caller can abort the input without interrupting the fiber.
	const cancelled = Effect.callback<never>((resume) => {
		const abort = () => resume(Effect.interrupt);
		if (signal.aborted) return abort();
		signal.addEventListener("abort", abort, { once: true });
		return Effect.sync(() => signal.removeEventListener("abort", abort));
	});
	const prepare = Effect.gen(function* () {
		const warn = (message: string) => input.emit({ kind: "warning", message });
		function fail(message: string) {
			warn(message);
			return Effect.fail(new Error(message));
		}
		const [first, ...rest] = input.requests;
		if (!first || input.mode !== "bundle") return yield* fail("Expected a bundle request");
		const specs = input.requests.map(({ spec }) => spec);
		if (!specs.every(isPin))
			return yield* fail("Use exact Python release pins such as build==1.2.2.");
		if (input.harness.platforms._tag !== "All")
			return yield* fail("Native wheels target the running Python only.");
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const runner = yield* ManagerRunner;
		const { tool } = input.settings;
		input.emit({ kind: "progress", message: `Resolving wheels with ${tool}` });
		const workspace = yield* fs.makeTempDirectoryScoped({ prefix: "packall-python-" });
		yield* runner.prepare({ tool, specs, workspace, warn });
		const wheels = path.join(workspace, "wheels");
		const names = (yield* fs.readDirectory(wheels)).toSorted();
		if (!Arr.isArrayNonEmpty(names) || names.some((name) => !name.endsWith(".whl")))
			return yield* fail("Expected only wheels from the Python manager.");
		const payloads = yield* Effect.forEach(names, (filename) =>
			Effect.gen(function* () {
				const bytes = yield* fs.readFile(path.join(wheels, filename));
				input.stage(filename, bytes);
				return {
					id: filename,
					filename,
					source: { path: filename },
					// The runner supplies no independent expected checksum for this wheel.
					hashes: [],
					placement: { _tag: "Fixed" as const, groupId: "wheels" },
				};
			}),
		);
		return {
			registration: input.registration,
			requests: input.requests.map((request) => ({ ...request, targets: [] })),
			packages: [],
			groups: [
				{
					id: "wheels",
					prefixable: true,
					requestIds: [first.id, ...rest.map((request) => request.id)] as const,
					files: Arr.map(names, (payloadId) => ({
						payloadId,
						relativePath: `wheels/${payloadId}`,
					})),
				},
			] as const,
			payloads,
			supportsManifestV2: false,
			guide: {
				contents: "Python wheels for the bundling interpreter and platform.",
				// Naming each file keeps configured find-links sources out of the install.
				instructions: `From the directory containing wheels, run \`python -m pip install --no-index ${names.map((name) => `wheels/${name}`).join(" ")}\`.`,
			},
		};
	});
	return Effect.suspend(() =>
		signal.aborted ? Effect.interrupt : Effect.raceFirst(cancelled, Effect.scoped(prepare)),
	);
}

/**
 * Register as experimental with a Node host and select the files report.
 * Resolves exact numeric release pins together for the supplied runner.
 * @since next
 */
export const pypiNativePlugin = Plugin.make({
	id: "pypi-native",
	version: manifest.version,
	description: "Bundle local-interpreter wheels with pip or uv.",
	settings: nativeSettings,
	prepareBundle,
});
