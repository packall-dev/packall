import { delimiter, join } from "node:path";

import { vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

export const windows = process.platform === "win32";

/** Puts a fake `manager` on PATH that saves its arguments, prints `lines` to stderr and exits with `code`. */
export const fakeNpm = (code: number, lines: readonly string[] = [], manager = "npm") =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const dir = yield* fs.makeTempDirectoryScoped({ prefix: "packall-test-" });
		yield* fs.writeFileString(join(dir, "output.txt"), lines.join("\n"));
		const script = windows
			? `@echo %*> "%~dp0args.txt"\r\n@type "%~dp0output.txt" >&2\r\n@exit /b ${code}\r\n`
			: `#!/bin/sh\necho "$@" > "$(dirname "$0")/args.txt"\ncat "$(dirname "$0")/output.txt" >&2\nexit ${code}\n`;
		const file = join(dir, windows ? manager + ".cmd" : manager);
		yield* fs.writeFileString(file, script, { mode: 0o755 });
		yield* Effect.acquireRelease(
			Effect.sync(() => vi.stubEnv("PATH", dir + delimiter + process.env.PATH)),
			() => Effect.sync(() => vi.unstubAllEnvs()),
		);
		return dir;
	});
