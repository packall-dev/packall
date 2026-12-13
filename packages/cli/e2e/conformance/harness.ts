import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeCrypto, NodePath, NodeServices } from "@effect/platform-node";
import { Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { cliConfig } from "@packall/cli-core";
import { layerArchiver } from "@packall/core/node";
import { Tty } from "@packall/host/cli";
import { emptyNpmrc, parseNpmrc, strictTls } from "@packall/npm";
import { Npmrc } from "@packall/npm/command";
import { bundleCommand } from "../../src/commands.js";
import { layerReplayTransport } from "./replay.js";

/** What one run produced, before any of it is normalised. */
export type RunOutput = {
	/** The arguments the case ran with, before `--out`. */
	readonly args: ReadonlyArray<string>;
	/** The `--json` document, or the path of each artifact a text run wrote. */
	readonly stdout: string;
	/** Everything human-readable, including the summary. */
	readonly stderr: string;
	readonly outDir: string;
	/** Every URL the run asked for, in the order it asked. */
	readonly requests: ReadonlyArray<string>;
};

const nodePath = Effect.runSync(
	Effect.provide(
		Effect.gen(function* () {
			return yield* Path.Path;
		}),
		NodePath.layer,
	),
);

/**
 * The file `--npmrc` names, and no other.
 *
 * The real loader also searches the home and working directories and reads the
 * environment, so whoever ran the suite would be supplying half its
 * configuration — a registry override or a `strict-ssl` in a developer's own
 * file would change what these snapshots record.
 */
const layerNpmrc: Layer.Layer<Npmrc> = Layer.succeed(Npmrc)({
	load: (explicitPath) =>
		Effect.gen(function* () {
			if (explicitPath === undefined) {
				return { config: emptyNpmrc, sources: [], tls: strictTls, warnings: [] };
			}

			const fs = yield* FileSystem.FileSystem;
			// A case naming a file that is not there is a defect in the case table.
			const content = yield* Effect.orDie(fs.readFileString(explicitPath));
			return {
				config: parseNpmrc(content, {}),
				sources: [explicitPath],
				tls: strictTls,
				warnings: [],
			};
		}),
});

/**
 * A host that answers no to both questions.
 *
 * Non-interactive so the renderer emits milestones rather than repainting, and
 * unable to prompt so every prompt takes the answer a pipe would give it. A
 * case that wants the other branch passes the flag instead.
 */
const layerTty = (cwd: string, out: { stdout: string; stderr: string }): Layer.Layer<Tty> =>
	Layer.succeed(Tty)({
		isInteractive: false,
		canPrompt: false,
		platform: process.platform,
		columns: 80,
		write: (text) => void (out.stderr += text),
		writeOut: (text) => void (out.stdout += text),
		exit: () => {},
		cwd,
		path: nodePath,
	});

/**
 * Runs the real command in its own directory, with the registry replayed.
 *
 * The directory is unique per run and removed afterwards, including on
 * failure: these runs write tarballs, and a suite that left them behind would
 * be a slow leak in whatever `TMPDIR` points at.
 */
export const runCase = async (
	args: ReadonlyArray<string>,
	body: (output: RunOutput) => Promise<void>,
): Promise<void> => {
	const dir = await mkdtemp(join(tmpdir(), "packall-conformance-"));
	const outDir = join(dir, "out");
	const out = { stdout: "", stderr: "" };
	const requests: Array<string> = [];

	try {
		await Effect.runPromise(
			Command.runWith(bundleCommand, { version: cliConfig.version })([
				...args,
				"--out",
				outDir,
			]).pipe(
				Effect.provide(
					Layer.mergeAll(
						NodeServices.layer,
						NodeCrypto.layerDigest,
						layerArchiver,
						layerReplayTransport(requests),
						layerNpmrc,
						layerTty(dir, out),
					),
				),
			),
		);

		await body({ ...out, args, outDir, requests });
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
};
