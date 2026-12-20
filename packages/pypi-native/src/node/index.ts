import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";

import { Plugin, Setting } from "@packall/plugin";
import manifest from "../../package.json" with { type: "json" };
import { run } from "./run.js";

const settings = {
	tool: Setting.String.pipe(
		Setting.withSchema(Schema.String.check(Schema.isPattern(/^(pip|uv)$/))),
		Setting.withDefault("pip"),
		Setting.withDescription("Resolve wheels with pip or uv."),
	),
};
type Inputs = Plugin.BundleInputs<typeof settings>;

function fail(input: Inputs, message: string): never {
	input.emit({ kind: "warning", message });
	throw new Error(message);
}

async function download(input: Inputs, dir: string, specs: string[]) {
	const { signal } = input;
	const pip = [
		"-I",
		"-m",
		"pip",
		"--disable-pip-version-check",
		"--no-input",
		"--no-cache-dir",
		"download",
		"--only-binary=:all:",
		"--dest",
		"wheels",
	];
	let requirements = specs;
	const pythonHint =
		"Put python with pip on PATH. Check that compatible wheels exist for every dependency.";
	let hint = pythonHint;
	try {
		if (input.settings.tool === "uv") {
			const python = await run(
				"python",
				["-I", "-X", "utf8", "-c", "import sys; print(sys.executable)"],
				dir,
				signal,
			);
			await writeFile(join(dir, "requirements.in"), specs.join("\n"));
			hint =
				"Put uv on PATH and check that uv can resolve compatible wheels for this Python.";
			await run(
				"uv",
				[
					"pip",
					"compile",
					"--no-config",
					"--no-cache",
					"--no-python-downloads",
					"--python",
					python,
					"--only-binary",
					":all:",
					"--generate-hashes",
					"-o",
					"requirements.txt",
					"requirements.in",
				],
				dir,
				signal,
			);
			requirements = ["--require-hashes", "--no-deps", "-r", "requirements.txt"];
		}
		hint = pythonHint;
		await run("python", [...pip, ...requirements], dir, signal);
	} catch {
		signal.throwIfAborted();
		fail(input, hint);
	}
}

async function* prepareBundle(input: Inputs) {
	const [first, ...rest] = input.requests;
	if (!first || input.mode !== "bundle") throw new Error("Expected a bundle request");
	const specs = input.requests.map(({ spec }) => spec);
	if (
		specs.some(
			(spec) => !/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?==[0-9]+(?:\.[0-9]+)*$/i.test(spec),
		)
	)
		fail(input, "Use exact Python release pins such as build==1.2.2.");
	if (input.harness.platforms._tag !== "All")
		fail(input, "Native wheels target the running Python only.");
	yield { kind: "progress" as const, message: `Resolving wheels with ${input.settings.tool}` };
	input.signal.throwIfAborted();
	const dir = await mkdtemp(join(tmpdir(), "packall-python-"));
	try {
		await download(input, dir, specs);
		const wheels = join(dir, "wheels");
		const names = (await readdir(wheels)).toSorted();
		if (!Arr.isArrayNonEmpty(names) || names.some((name) => !name.endsWith(".whl")))
			fail(input, "Expected only wheels from pip download.");
		for (const name of names) {
			// oxlint-disable-next-line no-await-in-loop -- Stage one wheel at a time to bound memory.
			const bytes = await readFile(join(wheels, name), { signal: input.signal });
			input.signal.throwIfAborted();
			input.stage(name, bytes);
		}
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
			payloads: Arr.map(names, (filename) => ({
				id: filename,
				filename,
				source: { path: filename },
				hashes: [],
				placement: { _tag: "Fixed" as const, groupId: "wheels" },
			})),
			supportsManifestV2: false,
			guide: {
				contents: "Python wheels for the bundling interpreter and platform.",
				instructions: `From the directory containing wheels, run \`python -m pip install --no-index --find-links wheels ${specs.join(" ")}\`.`,
			},
		};
	} finally {
		await rm(dir, { recursive: true, force: true, maxRetries: 3 });
	}
}

/**
 * Register as experimental with a Node host and select the files report.
 * Resolves exact numeric release pins together for the Python on PATH.
 * @since next
 */
export const pypiNativePlugin = Plugin.make({
	id: "pypi-native",
	version: manifest.version,
	description: "Bundle local-interpreter wheels with pip or uv.",
	settings,
	prepareBundle,
});
