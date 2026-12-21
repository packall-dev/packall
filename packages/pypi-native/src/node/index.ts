import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ManagerRunner } from "../index.js";
import { run } from "./run.js";

const hints = {
	uv: "Put uv on PATH and check that uv can resolve compatible wheels for this Python.",
	python: "Put python with pip on PATH. Check that compatible wheels exist for every dependency.",
};

/** Uses python on PATH and, for uv resolution, the uv executable.
 * @since next
 */
export const layerManagerRunner = Layer.succeed(ManagerRunner)({
	prepare: ({ workspace: dir, tool, specs, warn }) =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const execute = (command: keyof typeof hints, args: string[]) =>
				run(command, args, dir).pipe(
					Effect.tapError(() => Effect.sync(() => warn(hints[command]))),
				);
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
			// A file keeps long pin lists clear of the command-line length limit.
			yield* fs.writeFileString(path.join(dir, "requirements.in"), specs.join("\n"));
			let requirements = ["-r", "requirements.in"];
			if (tool === "uv") {
				const python = yield* execute("python", [
					"-I",
					"-X",
					"utf8",
					"-c",
					"import sys; print(sys.executable)",
				]);
				yield* execute("uv", [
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
				]);
				requirements = ["--require-hashes", "--no-deps", "-r", "requirements.txt"];
			}
			yield* execute("python", [...pip, ...requirements]);
		}),
});
