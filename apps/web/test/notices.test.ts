import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createElement } from "react";

const deployment = vi.hoisted(() => {
	const config: {
		previewChannel: "next" | "preview" | undefined;
		revision: string;
		stableUrl: string;
	} = { previewChannel: undefined, revision: "", stableUrl: "https://packall.vercel.app/" };
	return config;
});
vi.mock("../src/configs/deployment.config", async (importOriginal) => ({
	...(await importOriginal<object>()),
	deploymentConfig: deployment,
}));

// Active on any date, so the prerender test below proves the server snapshot,
// not the dates, is what keeps it out of the HTML.
const configured = vi.hoisted(() => ({
	slug: "always-on",
	startDate: "2000-01-01" as const,
	description: "Configured for the prerender test.",
	destination: { href: "https://example.test/", label: "Open", isVerified: true },
}));
vi.mock("../src/configs/announcement.config", () => ({ announcement: configured }));

import type { Announcement } from "../src/configs/announcement.config";
import { previewDeployment } from "../src/configs/preview-deployment";
import { AnnouncementNotice, PreviewBanner } from "../src/features/notices";
import {
	announcementKey,
	calendarDate,
	isAnnouncementActive,
} from "../src/features/notices/announcement";
import { msUntilTomorrow } from "../src/features/notices/today";
import { announcementVisibility } from "../src/features/notices/use-announcement";
import { versionLine } from "../src/features/runner/shell/session";

const sha = "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b";

const sample: Announcement = {
	slug: "ecosystems-preview",
	startDate: "2026-12-20",
	endDate: "2027-01-10",
	description: "Try PyPI bundling before it ships.",
	destination: {
		href: "https://packall-next.example.test/run",
		label: "Open the preview",
		isVerified: true,
	},
};

const memoryStorage = (): Storage => {
	const values = new Map<string, string>();
	return {
		get length() {
			return values.size;
		},
		clear: () => values.clear(),
		getItem: (name) => values.get(name) ?? null,
		key: (index) => [...values.keys()][index] ?? null,
		removeItem: (name) => void values.delete(name),
		setItem: (name, value) => void values.set(name, value),
	};
};

const refusing = (): Storage => ({
	...memoryStorage(),
	setItem: () => {
		throw new DOMException("quota", "QuotaExceededError");
	},
});

const stubWindow = (stores: { localStorage: () => Storage; sessionStorage: () => Storage }) => {
	vi.stubGlobal("window", {
		get localStorage() {
			return stores.localStorage();
		},
		get sessionStorage() {
			return stores.sessionStorage();
		},
		addEventListener: () => undefined,
		removeEventListener: () => undefined,
	});
};

const blocked = (): Storage => {
	throw new DOMException("denied", "SecurityError");
};

const renderBanner = () => renderToStaticMarkup(createElement(PreviewBanner));

afterEach(() => {
	deployment.previewChannel = undefined;
	deployment.revision = "";
	vi.unstubAllGlobals();
});

it.each([
	["preview", "next", { channel: "next", revision: sha }],
	["preview", "feature/x", { channel: "preview", revision: sha }],
	["preview", undefined, { channel: "preview", revision: sha }],
	["production", "main", { channel: "", revision: "" }],
	["production", "next", { channel: "", revision: "" }],
	["development", "next", { channel: "", revision: "" }],
	[undefined, "next", { channel: "", revision: "" }],
])("VERCEL_ENV %s on branch %s is %o", (vercelEnv, branch, expected) => {
	expect(previewDeployment(vercelEnv, branch, sha)).toEqual(expected);
});

it("reads no revision a preview build was not given", () => {
	expect(previewDeployment("preview", "next", undefined)).toEqual({
		channel: "next",
		revision: "",
	});
});

it.each([
	[undefined, sha, "version: 0.6.0"],
	["next", sha, "version: 0.6.0 · Next · 1a2b3c4"],
	["preview", sha, "version: 0.6.0 · Preview · 1a2b3c4"],
	["next", "", "version: 0.6.0 · Next"],
] as const)("the terminal on channel %s with revision %j reads %j", (channel, revision, line) => {
	expect(versionLine("0.6.0", channel, revision)).toBe(line);
});

describe("announcement dates", () => {
	it("keys a dismissal on the start date and slug alone", () => {
		expect.soft(announcementKey(sample)).toBe("announcement:2026-12-20-ecosystems-preview");
		expect
			.soft(announcementKey({ ...sample, description: "Edited.", endDate: "2027-02-01" }))
			.toBe(announcementKey(sample));
		expect
			.soft(announcementKey({ ...sample, startDate: "2027-03-01" }))
			.not.toBe(announcementKey(sample));
		expect
			.soft(announcementKey({ ...sample, slug: "other" }))
			.not.toBe(announcementKey(sample));
	});

	it.each([
		["2026-12-19", false],
		["2026-12-20", true],
		["2027-01-10", true],
		["2027-01-11", false],
	])("on %s is active: %s", (today, isActive) => {
		expect(isAnnouncementActive(sample, today)).toBe(isActive);
	});

	it("runs with no end date until it is removed", () => {
		const { endDate: _, ...open } = sample;
		expect(isAnnouncementActive(open, "2030-01-01")).toBe(true);
	});

	it.each([
		["unverified", { ...sample.destination, isVerified: false }],
		["not https", { ...sample.destination, href: "http://packall-next.example.test/" }],
		["relative", { ...sample.destination, href: "/run" }],
	])("hides a destination that is %s", (_, destination) => {
		expect(isAnnouncementActive({ ...sample, destination }, "2026-12-25")).toBe(false);
	});

	it("reads the date in the visitor's time zone", () => {
		expect(calendarDate(new Date(2026, 11, 5, 23, 59))).toBe("2026-12-05");
	});
});

describe("dismissals", () => {
	const key = announcementKey(sample);

	beforeEach(() => {
		vi.resetModules();
	});

	it("keeps a dismissal in localStorage across visits", async () => {
		const local = memoryStorage();
		stubWindow({ localStorage: () => local, sessionStorage: memoryStorage });
		const { dismiss } = await import("../src/features/notices/dismissals");
		dismiss(key);

		vi.resetModules();
		const fresh = await import("../src/features/notices/dismissals");
		expect.soft(local.getItem(key)).toBe("dismissed");
		expect.soft(fresh.isDismissed(key)).toBe(true);
		expect.soft(fresh.isDismissed("announcement:2027-03-01-ecosystems-preview")).toBe(false);
	});

	it("falls back to the session when localStorage refuses the write", async () => {
		const session = memoryStorage();
		stubWindow({ localStorage: refusing, sessionStorage: () => session });
		const { dismiss } = await import("../src/features/notices/dismissals");
		dismiss(key);

		vi.resetModules();
		const fresh = await import("../src/features/notices/dismissals");
		expect.soft(session.getItem(key)).toBe("dismissed");
		expect.soft(fresh.isDismissed(key)).toBe(true);
	});

	it("remembers a dismissal on the page when storage is blocked", async () => {
		stubWindow({ localStorage: blocked, sessionStorage: blocked });
		const { dismiss, isDismissed } = await import("../src/features/notices/dismissals");
		expect.soft(isDismissed(key)).toBe(false);
		dismiss(key);
		expect.soft(isDismissed(key)).toBe(true);
	});
});

describe("preview banner", () => {
	it("renders nothing on production and off Vercel", () => {
		expect(renderBanner()).toBe("");
	});

	it.each([
		["next", "Next preview"],
		["preview", "Branch preview"],
	] as const)("names the %s channel, its revision and the way back", (channel, label) => {
		deployment.previewChannel = channel;
		deployment.revision = sha;
		const markup = renderBanner();
		expect.soft(markup).toContain(label);
		expect.soft(markup).toContain(`>1a2b3c4</a>`);
		expect.soft(markup).toContain(`/-/commit/${sha}`);
		expect.soft(markup).not.toContain("npm");
		expect.soft(markup).not.toContain("Unreleased");
		expect.soft(markup).toContain('href="https://packall.vercel.app/"');
		expect.soft(markup).toContain("Send feedback");
		expect.soft(markup).not.toContain("Dismiss");
	});

	it("leaves the revision out when the build had none", () => {
		deployment.previewChannel = "next";
		expect(renderBanner()).not.toContain("/-/commit/");
	});
});

it("keeps an active announcement out of prerendered HTML", () => {
	expect.soft(isAnnouncementActive(configured, calendarDate(new Date()))).toBe(true);
	expect
		.soft(renderToStaticMarkup(createElement(AnnouncementNotice, { variant: "row" })))
		.toBe("");
});

describe("an announcement left open", () => {
	const page = () => {
		const win = Object.assign(new EventTarget(), {
			localStorage: memoryStorage(),
			sessionStorage: memoryStorage(),
		});
		const doc = Object.assign(new EventTarget(), {
			visibilityState: "visible" as DocumentVisibilityState,
		});
		vi.stubGlobal("window", win);
		vi.stubGlobal("document", doc);
		return { win, doc };
	};

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("counts to the next local midnight", () => {
		expect.soft(msUntilTomorrow(new Date(2026, 11, 19, 23, 59))).toBe(60_000);
		expect.soft(msUntilTomorrow(new Date(2026, 11, 19))).toBe(24 * 60 * 60 * 1000);
	});

	it.each([
		["appears on its start date", new Date(2026, 11, 19, 23, 59), false, true],
		["leaves after its end date", new Date(2027, 0, 10, 23, 59), true, false],
	])("%s at midnight", (_, start, before, after) => {
		page();
		vi.setSystemTime(start);
		const { subscribe, getSnapshot } = announcementVisibility(sample);
		const listener = vi.fn<() => void>();
		const stop = subscribe(listener);
		expect.soft(getSnapshot()).toBe(before);

		vi.advanceTimersByTime(2 * 60 * 1000);
		expect.soft(listener).toHaveBeenCalledOnce();
		expect.soft(getSnapshot()).toBe(after);
		stop();
	});

	it.each([
		[
			"the tab is shown again",
			({ doc }: ReturnType<typeof page>) => {
				doc.dispatchEvent(new Event("visibilitychange"));
			},
		],
		[
			"the page is restored",
			({ win }: ReturnType<typeof page>) => {
				win.dispatchEvent(new Event("pageshow"));
			},
		],
	])("reads the date again when %s, with no timer or storage event", (_, resume) => {
		const handles = page();
		vi.setSystemTime(new Date(2026, 11, 19, 12));
		const { subscribe, getSnapshot } = announcementVisibility(sample);
		const listener = vi.fn<() => void>();
		const stop = subscribe(listener);

		// The device slept through midnight: the clock moved, no timer ran.
		vi.setSystemTime(new Date(2026, 11, 21, 9));
		resume(handles);
		expect.soft(listener).toHaveBeenCalledOnce();
		expect.soft(getSnapshot()).toBe(true);
		stop();
	});

	it("ignores the tab being hidden", () => {
		const { doc } = page();
		vi.setSystemTime(new Date(2026, 11, 19, 12));
		const listener = vi.fn<() => void>();
		const stop = announcementVisibility(sample).subscribe(listener);
		doc.visibilityState = "hidden";
		doc.dispatchEvent(new Event("visibilitychange"));
		expect(listener).not.toHaveBeenCalled();
		stop();
	});

	it("clears its timer and listeners when unsubscribed", () => {
		const { win, doc } = page();
		vi.setSystemTime(new Date(2026, 11, 19, 12));
		const listener = vi.fn<() => void>();
		const stop = announcementVisibility(sample).subscribe(listener);
		expect.soft(vi.getTimerCount()).toBe(1);

		stop();
		expect.soft(vi.getTimerCount()).toBe(0);
		doc.dispatchEvent(new Event("visibilitychange"));
		win.dispatchEvent(new Event("pageshow"));
		win.dispatchEvent(new Event("storage"));
		vi.advanceTimersByTime(3 * 24 * 60 * 60 * 1000);
		expect.soft(listener).not.toHaveBeenCalled();
	});

	it("keeps one timer armed across days", () => {
		page();
		vi.setSystemTime(new Date(2026, 11, 19, 12));
		const listener = vi.fn<() => void>();
		const stop = announcementVisibility(sample).subscribe(listener);
		vi.advanceTimersByTime(3 * 24 * 60 * 60 * 1000);
		expect.soft(listener).toHaveBeenCalledTimes(3);
		expect.soft(vi.getTimerCount()).toBe(1);
		stop();
	});
});
