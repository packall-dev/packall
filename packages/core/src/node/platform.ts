/**
 * The machine we are currently running on.
 *
 * One function, in its own file, for the reason the whole `/node` subpath
 * exists: it reads `process`, and importing `@packall/core` has to stay safe in
 * a browser. Everything else in `platform.ts` is string work over what a
 * manifest declares — it has no host and needs none, so it stays on the main
 * entry where the engine can reach it.
 */

import type { PlatformTarget } from "../platform.js";

/** The machine we are currently running on. */
export const currentPlatform = (): PlatformTarget => ({
	os: process.platform,
	cpu: process.arch,
});
