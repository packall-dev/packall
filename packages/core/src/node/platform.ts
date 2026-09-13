import type { PlatformTarget } from "../platform.js";

/** The machine we are currently running on. */
export const currentPlatform = (): PlatformTarget => ({
	os: process.platform,
	cpu: process.arch,
});
