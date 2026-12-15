import { describe, expect, it } from "vitest";

import type { Phase, ProgressEvent } from "@packall/core";
import * as Format from "../../src/cli/format.js";
import { ProgressRenderer } from "../../src/cli/renderer.js";

const ESC = "\u001b";

/**
 * Captures everything written, plus a controllable clock and animation timer.
 *
 * The ticker is injected rather than left to `setInterval` so the spinner is
 * stepped by hand: a test that had to wait real milliseconds for a frame would
 * be both slow and flaky.
 */
const harness = (options: {
	interactive: boolean;
	quiet?: boolean;
	preflightTimeoutMs?: number;
}) => {
	const written: Array<string> = [];
	let clock = 0;
	let ticking: (() => void) | undefined;
	let stopped = 0;

	const renderer = new ProgressRenderer({
		interactive: options.interactive,
		quiet: options.quiet ?? false,
		write: (text) => void written.push(text),
		now: () => clock,
		columns: 80,
		frameIntervalMs: 0,
		preflightTimeoutMs: options.preflightTimeoutMs ?? 0,
		ticker: (tick) => {
			ticking = tick;
			return () => {
				ticking = undefined;
				stopped += 1;
			};
		},
	});

	return {
		renderer,
		written,
		output: () => written.join(""),
		advance: (ms: number) => {
			clock += ms;
		},
		/** Whether an animation is currently running. */
		isTicking: () => ticking !== undefined,
		stopCount: () => stopped,
		/** Fires the animation timer, as the real one would. */
		tick: (times = 1) => {
			for (let i = 0; i < times; i++) ticking?.();
		},
	};
};

/** The fields of an npm package in a run whose default is npm. */
const npm = (name: string, version: string) => ({
	ecosystem: "npm",
	name,
	version,
	label: `${name}@${version}`,
});

const feed = (renderer: ProgressRenderer, events: ReadonlyArray<ProgressEvent>) => {
	for (const event of events) renderer.handle(event);
};

describe("ProgressRenderer — interactive", () => {
	it("draws a bar, counts, bytes and an ETA during download", () => {
		const h = harness({ interactive: true });
		feed(h.renderer, [
			{ _tag: "PhaseStarted", phase: "download", total: 4 },
			{
				_tag: "DownloadCompleted",
				...npm("lodash", "4.17.21"),
				bytes: 1000,
				completedCount: 1,
				totalCount: 4,
			},
		]);
		h.advance(1000);

		const frame = h.renderer.frame();
		expect(frame).toContain("1/4");
		expect(frame).toContain("lodash@4.17.21");
		expect(frame).toContain("1.0 KB");
		expect(frame).toContain("ETA");
	});

	const pypi = {
		ecosystem: "pypi",
		name: "requests",
		version: "2.32.3",
		label: "pypi:requests==2.32.3",
	};

	it.each<{ phase: Phase; event: ProgressEvent }>([
		{
			phase: "resolve",
			event: { _tag: "PackageResolved", ...pypi, resolvedCount: 1, pendingCount: 0 },
		},
		{ phase: "download", event: { _tag: "DownloadStarted", ...pypi } },
		{
			phase: "download",
			event: {
				_tag: "DownloadCompleted",
				...pypi,
				bytes: 1,
				completedCount: 1,
				totalCount: 1,
			},
		},
	])("shows the label of a package on $event._tag", ({ phase, event }) => {
		const h = harness({ interactive: true });
		feed(h.renderer, [{ _tag: "PhaseStarted", phase, total: 1 }, event]);
		const frame = h.renderer.frame();
		expect.soft(frame).toContain("pypi:requests==2.32.3");
		expect.soft(frame).not.toContain("requests@2.32.3");
	});

	it("keeps every frame within the terminal width", () => {
		const h = harness({ interactive: true });
		feed(h.renderer, [
			{ _tag: "PhaseStarted", phase: "download", total: 100 },
			{
				_tag: "DownloadCompleted",
				...npm(
					"@some-org/an-extremely-long-package-name-that-will-not-fit",
					"1.0.0-beta.20240101",
				),
				bytes: 5_000_000,
				completedCount: 42,
				totalCount: 100,
			},
		]);
		expect(h.renderer.frame().length).toBeLessThanOrEqual(80);
	});

	it("redraws in place rather than scrolling", () => {
		const h = harness({ interactive: true });
		feed(h.renderer, [
			{ _tag: "PhaseStarted", phase: "resolve", total: 1 },
			{
				_tag: "PackageResolved",
				...npm("a", "1.0.0"),
				resolvedCount: 1,
				pendingCount: 0,
			},
			{
				_tag: "PackageResolved",
				...npm("b", "1.0.0"),
				resolvedCount: 2,
				pendingCount: 0,
			},
		]);
		expect(h.output()).toContain(`${ESC}[2K`);
	});

	it("throttles redraws", () => {
		const written: Array<string> = [];
		let clock = 0;
		const renderer = new ProgressRenderer({
			interactive: true,
			quiet: false,
			write: (t) => void written.push(t),
			now: () => clock,
			frameIntervalMs: 100,
			ticker: () => () => {},
		});
		const before = written.length;
		renderer.handle({ _tag: "PhaseStarted", phase: "resolve", total: 1 });
		// The announcement, plus the phase's own opening frame.
		expect(written.length - before).toBe(2);

		for (let i = 0; i < 50; i++) {
			renderer.handle({
				_tag: "PackageResolved",
				...npm(`p${i}`, "1.0.0"),
				resolvedCount: i,
				pendingCount: 0,
			});
		}
		// All fifty land inside the same 100ms window as that opening frame, so
		// only the very first draw of the window survives.
		expect(written.length - before).toBe(2);

		// ...and it resumes once the window has passed.
		clock = 250;
		renderer.handle({
			_tag: "PackageResolved",
			...npm("later", "1.0.0"),
			resolvedCount: 99,
			pendingCount: 0,
		});
		expect(written.length - before).toBe(3);
	});

	// Regression: `lastFrameAt` used to start at 0, which threw away the first
	// frame whenever the clock read below the frame interval — and left
	// throttling state leaking from one phase into the next.
	it("draws the first frame of every phase immediately", () => {
		const written: Array<string> = [];
		const clock = 1000;
		const renderer = new ProgressRenderer({
			interactive: true,
			quiet: false,
			write: (t) => void written.push(t),
			now: () => clock,
			frameIntervalMs: 100,
			ticker: () => () => {},
		});

		renderer.handle({ _tag: "PhaseStarted", phase: "resolve", total: 1 });
		renderer.handle({
			_tag: "PackageResolved",
			...npm("a", "1.0.0"),
			resolvedCount: 1,
			pendingCount: 0,
		});
		const afterResolve = written.length;
		expect(afterResolve).toBeGreaterThan(0);

		// A new phase must draw even though no time has passed on the clock.
		renderer.handle({ _tag: "PhaseStarted", phase: "download", total: 3 });
		renderer.handle({ _tag: "DownloadStarted", ...npm("b", "1.0.0") });
		expect(written.length).toBeGreaterThan(afterResolve);
	});
});

// The preflight check against a dead registry emits no events at all for ten
// seconds. Without something moving, that is indistinguishable from a hang —
// which is the whole complaint this renderer exists to answer.
describe("ProgressRenderer — waiting on a silent phase", () => {
	it("shows a moving spinner while preflight waits, counting towards the deadline", () => {
		const h = harness({ interactive: true, preflightTimeoutMs: 10_000 });
		feed(h.renderer, [{ _tag: "PhaseStarted", phase: "preflight" }]);

		const first = h.renderer.frame();
		expect(first).toContain("checking the registry");
		expect(first).toContain("0s / 10s");

		h.advance(3200);
		h.tick();
		const later = h.renderer.frame();
		expect(later).toContain("3s / 10s");
		// The glyph has to change, or the line is a still picture with a number on
		// it and the process still looks stuck.
		expect(later.slice(0, 4)).not.toBe(first.slice(0, 4));
	});

	it("keeps redrawing without any events arriving", () => {
		const h = harness({ interactive: true, preflightTimeoutMs: 10_000 });
		feed(h.renderer, [{ _tag: "PhaseStarted", phase: "preflight" }]);
		const afterStart = h.written.length;

		h.tick(5);
		expect(h.written.length - afterStart).toBe(5);
	});

	it("stops the animation when the phase ends", () => {
		const h = harness({ interactive: true });
		feed(h.renderer, [{ _tag: "PhaseStarted", phase: "preflight" }]);
		expect(h.isTicking()).toBe(true);

		feed(h.renderer, [{ _tag: "PhaseCompleted", phase: "preflight" }]);
		expect(h.isTicking()).toBe(false);
	});

	// A run that fails still has to leave the terminal usable: `finish` runs on
	// the way out either way, and a timer left alive would repaint over the error.
	it("stops the animation and clears the line on finish", () => {
		const h = harness({ interactive: true });
		feed(h.renderer, [{ _tag: "PhaseStarted", phase: "preflight" }]);
		h.renderer.finish();

		expect(h.isTicking()).toBe(false);
		expect(h.output().endsWith(`${ESC}[2K`)).toBe(true);
	});

	it("animates nothing once the run is done", () => {
		const h = harness({ interactive: true });
		feed(h.renderer, [{ _tag: "PhaseStarted", phase: "done" }]);
		expect(h.isTicking()).toBe(false);
	});

	it("never animates without a TTY", () => {
		const h = harness({ interactive: false });
		feed(h.renderer, [{ _tag: "PhaseStarted", phase: "preflight" }]);
		expect(h.isTicking()).toBe(false);
		expect(h.output()).toBe("Checking registry…\n");
	});

	it("never animates when quiet", () => {
		const h = harness({ interactive: true, quiet: true });
		feed(h.renderer, [{ _tag: "PhaseStarted", phase: "preflight" }]);
		expect(h.isTicking()).toBe(false);
		expect(h.output()).toBe("");
	});
});

describe("ProgressRenderer — non-interactive", () => {
	// Thousands of per-package lines is what turns a CI log into a scroll wall.
	it("prints milestones only, with no control characters", () => {
		const h = harness({ interactive: false });
		feed(h.renderer, [
			{ _tag: "PhaseStarted", phase: "download", total: 3 },
			{
				_tag: "DownloadCompleted",
				...npm("a", "1.0.0"),
				bytes: 10,
				completedCount: 1,
				totalCount: 3,
			},
			{
				_tag: "DownloadCompleted",
				...npm("b", "1.0.0"),
				bytes: 10,
				completedCount: 2,
				totalCount: 3,
			},
			{ _tag: "PhaseCompleted", phase: "download" },
		]);

		const output = h.output();
		expect(output).not.toContain(ESC);
		expect(output).not.toContain("\r");
		expect(output).toContain("Downloading 3 packages");
		expect(output).toContain("downloaded 2 packages");
	});
});

describe("ProgressRenderer — retries and warnings", () => {
	// A silent pause is indistinguishable from a hang, which is the exact
	// confusion this tool exists to remove.
	it("announces a retry", () => {
		const h = harness({ interactive: false });
		feed(h.renderer, [
			{
				_tag: "DownloadRetrying",
				...npm("flaky", "1.0.0"),
				attempt: 2,
				reason: "connection reset for https://registry.example/file?token=FAKE_QUERY",
			},
		]);
		expect(h.output()).toContain("retrying flaky@1.0.0 (attempt 2)");
		expect(h.output()).toContain("connection reset");
		expect(h.output()).not.toContain("FAKE_QUERY");
	});

	it("names the package in a retry by its label", () => {
		const h = harness({ interactive: false });
		feed(h.renderer, [
			{
				_tag: "DownloadRetrying",
				ecosystem: "pypi",
				name: "requests",
				version: "2.32.3",
				label: "pypi:requests==2.32.3",
				attempt: 2,
				reason: "connection reset",
			},
		]);
		expect(h.output()).toContain("retrying pypi:requests==2.32.3 (attempt 2)");
	});

	// Interleaving warnings with a live progress line makes both unreadable.
	it("collects warnings instead of interleaving them", () => {
		const h = harness({ interactive: true });
		feed(h.renderer, [
			{ _tag: "Warning", message: "x is deprecated" },
			{ _tag: "Warning", message: "y has no checksum" },
		]);
		expect(h.output()).toBe("");
		expect(h.renderer.collectedWarnings).toEqual(["x is deprecated", "y has no checksum"]);
	});
});

describe("ProgressRenderer — quiet", () => {
	it("writes nothing but still collects warnings", () => {
		const h = harness({ interactive: true, quiet: true });
		feed(h.renderer, [
			{ _tag: "PhaseStarted", phase: "download", total: 5 },
			{
				_tag: "DownloadCompleted",
				...npm("a", "1.0.0"),
				bytes: 1,
				completedCount: 1,
				totalCount: 5,
			},
			{ _tag: "Warning", message: "still important" },
		]);
		expect(h.output()).toBe("");
		expect(h.renderer.collectedWarnings).toEqual(["still important"]);
	});
});

describe("Format", () => {
	it.each([
		[0, "0 B"],
		[999, "999 B"],
		[1000, "1.0 KB"],
		[1_500_000, "1.5 MB"],
		[12_000_000, "12 MB"],
		[3_000_000_000, "3.0 GB"],
	])("formats %i bytes as %s", (input, expected) => {
		expect(Format.bytes(input)).toBe(expected);
	});

	it.each([
		[500, "500ms"],
		[1500, "2s"],
		[93_000, "1m 33s"],
		[3_700_000, "1h 1m"],
		// A whole unit says so once, rather than padding itself with an empty one.
		[60_000, "1m"],
		[3_600_000, "1h"],
	])("formats %i ms as %s", (input, expected) => {
		expect(Format.duration(input)).toBe(expected);
	});

	it("pluralises", () => {
		expect(Format.pluralize(1, "package")).toBe("1 package");
		expect(Format.pluralize(2, "package")).toBe("2 packages");
		expect(Format.pluralize(0, "entry", "entries")).toBe("0 entries");
	});

	it("draws a bar of fixed width", () => {
		expect(Format.bar(0, 4)).toBe("░░░░");
		expect(Format.bar(0.5, 4)).toBe("██░░");
		expect(Format.bar(1, 4)).toBe("████");
		expect(Format.bar(99, 4)).toBe("████");
	});

	// Package names are most distinctive at the tail, so the head is what goes.
	it("truncates from the start", () => {
		expect(Format.truncateStart("@babel/plugin-transform-x", 10)).toBe("…ansform-x");
		expect(Format.truncateStart("short", 10)).toBe("short");
		expect(Format.fit("ab", 5)).toBe("ab   ");
		expect(Format.fit("abcdef", 4)).toHaveLength(4);
	});

	// A counter redrawn ten times a second must not change ten times a second.
	it.each([
		[0, "0s"],
		[999, "0s"],
		[4200, "4s"],
		[-5, "0s"],
	])("formats %i ms as %s of elapsed time", (input, expected) => {
		expect(Format.seconds(input)).toBe(expected);
	});

	it("estimates remaining time only when it can", () => {
		expect(Format.eta(0, 10, 1000)).toBeUndefined();
		expect(Format.eta(10, 10, 1000)).toBeUndefined();
		expect(Format.eta(5, 10, 5000)).toBe("5s");
	});
});
