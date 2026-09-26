/**
 * What a run in the runner is counted as.
 *
 * The event is an allow-list: an outcome and a layout, each from a fixed
 * vocabulary. The case that matters most is the last one — a value typed after
 * `--layout` that is not a layout never reaches the event as typed.
 */
import { describe, expect, it } from "vitest";

import { runEvent } from "../src/features/runner/shell/usage";
import { RunOutcome } from "../src/lib/browser";

const completed = { outcome: RunOutcome.Completed, exitCode: 0 };

describe("runEvent", () => {
	it("tells a success, a failure and an interruption apart", () => {
		expect(runEvent([], completed).outcome).toBe("succeeded");
		expect(runEvent([], { ...completed, exitCode: 1 }).outcome).toBe("failed");
		expect(runEvent([], { outcome: RunOutcome.Interrupted, exitCode: 130 }).outcome).toBe(
			"interrupted",
		);
	});

	it("records the layout as it was asked for, in either spelling", () => {
		expect(runEvent(["react", "--layout", "single"], completed).layout).toBe("single");
		expect(runEvent(["--layout=flat", "react"], completed).layout).toBe("flat");
	});

	it("says a run that did not ask for a layout left it at its default", () => {
		expect(runEvent(["react@19.2.8"], completed).layout).toBe("default");
	});

	it("never sends a layout value that is not a layout", () => {
		expect(runEvent(["--layout", "@acme/private"], completed).layout).toBe("invalid");
		expect(runEvent(["--layout"], completed).layout).toBe("invalid");
	});
});
