import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { announcePlatform, Tty } from "../cli/tty.js";
import { userConfigLocations } from "./config.js";

export const layerTty: Layer.Layer<Tty, never, Path.Path> = Layer.effect(Tty)(
	Effect.gen(function* () {
		const path = yield* Path.Path;

		// Does nothing on Node. Every host layer announces its own platform.
		announcePlatform(process.platform);

		return {
			isInteractive: Boolean(process.stderr.isTTY),
			stdoutIsTerminal: Boolean(process.stdout.isTTY),
			env: process.env,
			// stdin, not stderr: `packall … < list.txt` has a terminal to draw on and nothing to
			// read an answer from.
			canPrompt: Boolean(process.stdin.isTTY && process.stdin.readable),
			platform: process.platform,
			columns: process.stderr.columns ?? 80,
			write: (text) => void process.stderr.write(text),
			writeOut: (text) => void process.stdout.write(text),
			// `exitCode` rather than `process.exit`, which could truncate the error message before
			// pending writes flush.
			exit: (code) => {
				process.exitCode = code;
			},
			cwd: process.cwd(),
			...userConfigLocations(),
			path,
		};
	}),
);
