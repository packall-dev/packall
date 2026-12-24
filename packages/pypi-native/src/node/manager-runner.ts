import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ManagerRunner } from "../manager-runner.js";
import { Reason, run } from "./run.js";
import type { RunError } from "./run.js";

const pathHintByManager = {
	uv: "Put uv on PATH.",
	pip: "Put python or python3 on PATH, with pip installed.",
} as const;

const adviceByReason = {
	[Reason.NoPip]:
		"Python found no pip outside user site-packages, which are ignored. Check with `python -I -m pip --version`, or use a virtual environment that has pip.",
	[Reason.HashMismatch]:
		"A downloaded wheel does not match its expected hash. Find out why before using it.",
	[Reason.Network]: "PyPI could not be reached. Check the network and proxy settings.",
	[Reason.NoMatch]:
		"No compatible set of wheels was found. Check that each pin exists, that the pins do not conflict, and that every dependency has a wheel for this Python.",
	[Reason.Unknown]: "Check that Python has pip and that every dependency has a wheel for it.",
} as const satisfies Record<Exclude<Reason, typeof Reason.Missing>, string>;

/**
 * Uses python on PATH, or python3 when there is no python. Resolving with uv
 * also needs the uv executable.
 * @since next
 */
export const layerManagerRunner = Layer.succeed(ManagerRunner)({
	prepare: ({ workspace: dir, tool, specs, warn }) =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const explain = (manager: keyof typeof pathHintByManager) => (error: RunError) =>
				Effect.sync(() => {
					if (error.reason === Reason.Missing) return warn(pathHintByManager[manager]);
					warn(
						`${manager} failed. ${adviceByReason[error.reason]} Its output is hidden because it can contain credentials. Run ${manager} directly to see it.`,
					);
				});
			const locate = (command: string) =>
				run(command, ["-I", "-X", "utf8", "-c", "import sys; print(sys.executable)"], dir);
			const python = yield* locate("python").pipe(
				Effect.catchIf(
					(error) => error.reason === Reason.Missing,
					() => locate("python3"),
				),
				Effect.tapError((error) =>
					Effect.sync(() =>
						warn(
							error.reason === Reason.Missing
								? pathHintByManager.pip
								: "Python could not start. Run the python or python3 on PATH directly to see why.",
						),
					),
				),
			);
			const pip = [
				"-I",
				// The file from uv names the interpreter in UTF-8. Pip on Windows
				// otherwise reads it in the system code page.
				"-X",
				"utf8",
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
			// A file keeps long pin lists clear of the command-line length limit.
			yield* fs.writeFileString(path.join(dir, "requirements.in"), specs.join("\n"));
			let requirements = ["-r", "requirements.in"];
			if (tool === "uv") {
				yield* run(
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
				).pipe(Effect.tapError(explain("uv")));
				requirements = ["--require-hashes", "--no-deps", "-r", "requirements.txt"];
			}
			yield* run(python, [...pip, ...requirements], dir).pipe(
				Effect.tapError(explain("pip")),
			);
		}),
});
