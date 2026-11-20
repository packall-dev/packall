/**
 * What a host learns from `Tty.exit` about a failed run: the exit code and the
 * failing error's tag, and nothing of its message.
 *
 * The run goes through the real command with no specs, which fails inside the
 * handler before anything reaches a registry.
 */
import { NodeServices } from "@effect/platform-node";
import { Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect, it } from "vitest";

import { layerArchiver } from "@packall/core/node";
import { bundleCommand } from "../src/command.js";
import { layerNpmrc, layerTransport } from "../src/node/index.js";
import { errorTag } from "../src/summary.js";
import { Tty } from "../src/tty.js";

/** Runs `packall --dry-run`, collecting what it printed and every call to `exit`. */
const failingRun = async () => {
	const written: Array<string> = [];
	const exits: Array<ReadonlyArray<unknown>> = [];

	const tty = Layer.effect(Tty)(
		Effect.map(Path.Path, (path) => ({
			isInteractive: false,
			canPrompt: false,
			platform: "test",
			columns: 80,
			write: (text: string) => void written.push(text),
			writeOut: (text: string) => void written.push(text),
			exit: (...args: ReadonlyArray<unknown>) => void exits.push(args),
			cwd: process.cwd(),
			path,
		})),
	);

	await Command.runWith(bundleCommand, { version: "test" })(["--dry-run"]).pipe(
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				layerArchiver,
				layerNpmrc,
				layerTransport,
				tty.pipe(Layer.provide(NodeServices.layer)),
			),
		),
		Effect.runPromise,
	);

	return { printed: written.join(""), exits };
};

describe("a failed run, as the host hears it", () => {
	it("exits once, with the failing error's tag and not its message", async () => {
		const { printed, exits } = await failingRun();

		expect.soft(exits).toEqual([[1, "InputError"]]);
		expect.soft(printed).toContain("Input: Nothing to bundle.");
	});
});

describe("errorTag", () => {
	it.each([
		[
			"a tagged error",
			Object.assign(new Error("boom"), { _tag: "OutputError" }),
			"OutputError",
		],
		["a plain error", new Error("boom"), undefined],
		["a non-string tag", Object.assign(new Error("boom"), { _tag: 7 }), undefined],
		["a thrown string", "boom", undefined],
		["null", null, undefined],
	])("reads %s", (_, error, tag) => {
		expect(errorTag(error)).toBe(tag);
	});
});
