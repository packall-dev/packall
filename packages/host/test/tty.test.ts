/**
 * Asserts what `announcePlatform` leaves on the global. That it is enough for a real prompt is
 * asserted in `apps/web/test/prompts.test.ts`, which draws one with no `process`.
 */
import { afterEach, describe, expect, it } from "vitest";

import { announcePlatform } from "../src/cli/index.js";

type Host = { process?: { platform?: string | undefined } | undefined };

const host: Host = globalThis;
const real = host.process;

afterEach(() => {
	host.process = real;
});

/**
 * Read through a function, because `delete host.process` narrows the binding to `undefined` for the
 * rest of the block.
 */
const platformNow = (): string | undefined => host.process?.platform;

describe("announcePlatform", () => {
	it("leaves a host that already answers alone", () => {
		announcePlatform("browser");

		expect(host.process).toBe(real);
		expect(platformNow()).toBe(process.platform);
	});

	it("answers for a host that has no process at all", () => {
		// `delete` rather than `= undefined`: a page has no binding, so reading it is a
		// ReferenceError, while an undefined one gives a TypeError.
		delete host.process;

		announcePlatform("browser");

		expect(platformNow()).toBe("browser");
	});

	it("answers for a host with a process that is not Node's", () => {
		// A dev server can leave the object with no platform, which then reads as `undefined`
		// rather than throwing.
		const partial: { platform?: string | undefined } = {};
		host.process = partial;

		announcePlatform("browser");

		expect(partial.platform).toBe("browser");
	});
});
