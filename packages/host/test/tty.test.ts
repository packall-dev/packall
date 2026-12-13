/**
 * The one thing the `Tty` service does rather than describes.
 *
 * `announcePlatform` exists because of a crash nothing above it could catch:
 * Effect's prompts read `process.platform` from the global, so the browser
 * runner died on `ReferenceError: process is not defined` at the first
 * question — after a resolution had already been paid for, which is what made
 * it look like a resolver bug.
 *
 * What it does is asserted here; that it is *enough* is asserted in
 * `apps/web/test/prompts.test.ts`, which draws a real prompt with no `process`
 * at all. The two halves are apart because only one of them has a terminal.
 */
import { afterEach, describe, expect, it } from "vitest";

import { announcePlatform } from "../src/cli/index.js";

/** The global as this file is allowed to see it: one property, optional. */
type Host = { process?: { platform?: string | undefined } | undefined };

const host: Host = globalThis;
const real = host.process;

afterEach(() => {
	host.process = real;
});

/**
 * What the host answers now.
 *
 * Through a function rather than read inline, because `delete host.process`
 * narrows the binding to `undefined` for the rest of the block — and what these
 * assertions are about is what it holds *after* something put it back.
 */
const platformNow = (): string | undefined => host.process?.platform;

describe("announcePlatform", () => {
	it("leaves a host that already answers alone", () => {
		announcePlatform("browser");

		expect(host.process).toBe(real);
		expect(platformNow()).toBe(process.platform);
	});

	it("answers for a host that has no process at all", () => {
		// `delete` rather than `= undefined`, and the difference is the bug: an
		// undefined binding still *exists*, so reading through it is a TypeError.
		// A page has no binding, which is a ReferenceError — a different failure
		// with a different message, and the one that actually happened.
		delete host.process;

		announcePlatform("browser");

		expect(platformNow()).toBe("browser");
	});

	it("answers for a host with a process that is not Node's", () => {
		// What a dev server leaves behind: the object exists, the platform does
		// not. `process.platform` is then `undefined` rather than a throw, which
		// is why this failure only ever showed up in a production bundle.
		const partial: { platform?: string | undefined } = {};
		host.process = partial;

		announcePlatform("browser");

		expect(partial.platform).toBe("browser");
	});
});
