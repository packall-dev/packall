/**
 * What a host learns about a failed run through `FailureReporter`, and what
 * the person at the terminal still sees whatever the reporter does.
 *
 * Each run goes through the real command with no specs, which fails inside
 * the handler before anything reaches a registry.
 */
import { NodeServices } from "@effect/platform-node";
import { Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect, it } from "vitest";

import { layerArchiver } from "@packall/core/node";
import { bundleCommand } from "../src/command.js";
import { FailureReporter } from "../src/failure-reporter.js";
import { InputError } from "../src/input/input-error.js";
import { layerNpmrc, layerTransport } from "../src/node/index.js";
import { Tty } from "../src/tty.js";

/** Runs `packall --dry-run`, collecting what it printed and the exit code it asked for. */
const failingRun = async (reporter?: (error: unknown) => void) => {
	const written: Array<string> = [];
	let exitCode: number | undefined;

	const tty = Layer.effect(Tty)(
		Effect.map(Path.Path, (path) => ({
			isInteractive: false,
			canPrompt: false,
			platform: "test",
			columns: 80,
			write: (text: string) => void written.push(text),
			writeOut: (text: string) => void written.push(text),
			exit: (code: number) => {
				exitCode = code;
			},
			cwd: process.cwd(),
			path,
		})),
	);

	const run = Command.runWith(bundleCommand, { version: "test" })(["--dry-run"]).pipe(
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				layerArchiver,
				layerNpmrc,
				layerTransport,
				tty.pipe(Layer.provide(NodeServices.layer)),
			),
		),
	);

	await Effect.runPromise(
		reporter === undefined ? run : run.pipe(Effect.provideService(FailureReporter, reporter)),
	);

	return { printed: written.join(""), exitCode };
};

describe("FailureReporter", () => {
	it("hears about the failure the command reported, once", async () => {
		const reported: Array<unknown> = [];
		const { exitCode } = await failingRun((error) => reported.push(error));

		expect.soft(exitCode).toBe(1);
		expect.soft(reported).toHaveLength(1);
		expect.soft(reported[0]).toBeInstanceOf(InputError);
	});

	it("does nothing to the run when no host provides one", async () => {
		const { printed, exitCode } = await failingRun();

		expect.soft(exitCode).toBe(1);
		expect.soft(printed).toContain("Input: Nothing to bundle.");
	});

	it("cannot hide the error by throwing", async () => {
		const { printed, exitCode } = await failingRun(() => {
			throw new Error("reporter broke");
		});

		expect.soft(exitCode).toBe(1);
		expect.soft(printed).toContain("Input: Nothing to bundle.");
		expect.soft(printed).not.toContain("reporter broke");
	});
});
