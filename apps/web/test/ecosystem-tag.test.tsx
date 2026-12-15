import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { EcosystemTag } from "../src/features/runner/ecosystem-tag";

const render = (display?: unknown) =>
	renderToStaticMarkup(<EcosystemTag ecosystem={"custom"} display={display} />);

it("keeps the local Python artwork separate from the label and palette", () => {
	const html = render({
		icon: "logos:python",
		color: "red",
		src: "https://example.org/logo.svg",
	});
	expect(html).toContain("<img");
	expect(html).toContain('aria-hidden="true"');
	expect(html).toContain('alt=""');
	expect(html).toMatch(/src="\/runner-icons\/[a-f0-9]{64}\.svg"/);
	expect(html).toContain('loading="lazy"');
	expect(html).toContain("text-red-800 dark:text-red-300");
	expect(html).toContain("custom</span>");
	expect(html).not.toMatch(/example\.org|<svg/);
});

it("retains the label and applies only the hints this runner recognizes", () => {
	const icon = render({ icon: "package", color: "future" });
	expect(icon).toContain("lucide-package");
	expect(icon).toContain('aria-hidden="true"');
	expect(icon).toContain("text-terminal-dim");
	expect(icon).toContain("custom</span>");
	expect(icon).toBe(render({ icon: "package" }));
	const color = render({ icon: "future", color: "blue" });
	expect(color).toContain("text-blue-800 dark:text-blue-300");
	expect(color).not.toContain("<svg");
	expect(color).toBe(render({ color: "blue" }));
});

it("only lets a palette choice change the label's classes", () => {
	const icon = "package";
	const neutral = render({ icon });
	for (const [color, classes] of [
		["red", "text-red-800 dark:text-red-300"],
		["blue", "text-blue-800 dark:text-blue-300"],
	] as const) {
		expect(render({ icon, color })).toBe(neutral.replace("text-terminal-dim", classes));
	}
	const read = vi.fn<() => string>(() => "red");
	for (const color of [
		"red\n",
		"red;display:none",
		'red" style="display:none',
		{ [Symbol.toPrimitive]: read },
	]) {
		expect(render({ icon, color })).toBe(neutral);
	}
	expect(render(Object.defineProperty({ icon }, "color", { get: read }))).toBe(neutral);
	expect(read).not.toHaveBeenCalled();
});

it("falls back to a plain label without forwarding arbitrary data or calling accessors", () => {
	const plain = render();
	expect(plain).toContain("text-terminal-dim");
	expect(plain).toContain(">custom</span>");
	const get = vi.fn<() => string>(() => "package");
	for (const display of [
		null,
		"package",
		{ icon: "future", color: "future" },
		{ icon: "logos:unbundled" },
		{ icon: "https://api.iconify.design/logos/python.svg" },
		{ icon: "./python.svg" },
		{ icon: "__proto__", color: "constructor" },
		{ icon: "toString", color: "valueOf" },
		{ icon: ["package"], color: { toString: () => "blue" } },
		{ icon: get, color: "red bg-white" },
		{ icon: "<svg onload=alert(1)>", color: "url(https://example.org)" },
		{ icon: "https://example.org/icon.svg", color: "{{red}}" },
		{ title: "injected", style: { color: "red" }, dangerouslySetInnerHTML: { __html: "bad" } },
		Object.setPrototypeOf({}, { icon: "package", color: "blue" }),
		Object.defineProperty({}, "icon", { get }),
	]) {
		expect(render(display)).toBe(plain);
	}
	expect(get).not.toHaveBeenCalled();
});
