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

import type { Announcement } from "../src/configs/announcement.config";
import { previewDeployment } from "../src/configs/preview-deployment";
import { AnnouncementNotice, PreviewBanner } from "../src/features/notices";
import {
	announcementKey,
	calendarDate,
	isAnnouncementActive,
} from "../src/features/notices/announcement";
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
		["next", "Next preview · Unreleased"],
		["preview", "Branch preview · Unreleased"],
	] as const)("names the %s channel, its revision and the way back", (channel, label) => {
		deployment.previewChannel = channel;
		deployment.revision = sha;
		const markup = renderBanner();
		expect.soft(markup).toContain(label);
		expect.soft(markup).toContain(`>1a2b3c4</a>`);
		expect.soft(markup).toContain(`/-/commit/${sha}`);
		expect.soft(markup).toContain("npm still installs the published version.");
		expect.soft(markup).toContain('href="https://packall.vercel.app/"');
		expect.soft(markup).toContain("Send feedback");
		expect.soft(markup).not.toContain("Dismiss");
	});

	it("leaves the revision out when the build had none", () => {
		deployment.previewChannel = "next";
		expect(renderBanner()).not.toContain("/-/commit/");
	});
});

it("keeps the announcement out of prerendered HTML", () => {
	expect(renderToStaticMarkup(createElement(AnnouncementNotice, { variant: "row" }))).toBe("");
});
