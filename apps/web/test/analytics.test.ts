import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { createElement } from "react";

import { AnalyticsScript } from "../src/lib/analytics/script";

const config = vi.hoisted(() => ({
	enabled: false,
	websiteId: "website",
	tag: "next",
	scriptSrc: "https://cloud.umami.is/script.js",
}));
vi.mock("../src/configs/analytics.config", () => ({ analyticsConfig: config }));

import { analyticsDeployment } from "../src/configs/analytics-deployment";

it.each(["main", "next"])("enables deployed %s with an ID", (branch) => {
	expect(analyticsDeployment(branch, true, "website")).toEqual({ enabled: true, tag: branch });
});
it.each([undefined, "", "local", "Main", "feature/main", "main/fix", "next-fix"])(
	"denies branch %s",
	(branch) => {
		expect(analyticsDeployment(branch, true, "website").enabled).toBe(false);
	},
);
it.each(["main", "next"])("denies local runs and missing IDs on %s", (branch) => {
	expect(analyticsDeployment(branch, false, "website").enabled).toBe(false);
	for (const id of [undefined, "", "  "])
		expect(analyticsDeployment(branch, true, id).enabled).toBe(false);
});
describe("custom events", () => {
	it("does not trust an existing global tracker on a denied build", async () => {
		vi.stubEnv("VITE_ANALYTICS_ENABLED", "false");
		const spy = vi.fn<() => void>();
		vi.stubGlobal("umami", { track: spy });
		const { track } = await import("../src/lib/analytics/track");
		track("run");
		expect(spy).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
});

it("sends no pageviews on a denied build and keeps URL privacy on an allowed build", () => {
	config.enabled = false;
	expect(renderToStaticMarkup(createElement(AnalyticsScript))).toBe("");
	config.enabled = true;
	const markup = renderToStaticMarkup(createElement(AnalyticsScript));
	expect(markup).toContain('data-exclude-hash="true"');
	expect(markup).toContain('data-exclude-search="true"');
	expect(markup).toContain('data-tag="next"');
	expect(markup).toContain('data-website-id="website"');
	config.enabled = false;
});
