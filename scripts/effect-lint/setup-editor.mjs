import { lstatSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import getExePath from "@effect/tsgo/lib/getExePath";

const output = fileURLToPath(new URL("../../out/", import.meta.url));
const sdk = join(output, "effect-typescript");
const target = dirname(getExePath());

mkdirSync(output, { recursive: true });
if (lstatSync(sdk, { throwIfNoEntry: false })?.isSymbolicLink()) {
	unlinkSync(sdk);
}
// A junction needs no administrator privileges on Windows and keeps the SDK together.
symlinkSync(target, sdk, "junction");
