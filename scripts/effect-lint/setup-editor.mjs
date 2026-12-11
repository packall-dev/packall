import { lstatSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import getExePath from "@effect/tsgo/lib/getExePath";

const output = fileURLToPath(new URL("../../out/", import.meta.url));
const sdk = join(output, "effect-typescript");
const target = dirname(getExePath());

mkdirSync(output, { recursive: true });
// A junction needs no administrator privileges on Windows. The SDK's standard
// library files stay beside its compiler.
if (lstatSync(sdk, { throwIfNoEntry: false })?.isSymbolicLink()) {
	unlinkSync(sdk);
}
symlinkSync(target, sdk, "junction");
