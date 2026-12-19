import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

type Color = readonly [red: number, green: number, blue: number];

const css = readFileSync(new URL("../src/styles/app.css", import.meta.url), "utf8");

/** A theme's `--terminal-*` colours by role, as linear sRGB. */
function paletteIn(selector: ":root" | ".dark") {
	const block = css.match(
		new RegExp(`^\\${selector} \\{\\n\\t--terminal-surface[^}]+`, "m"),
	)?.[0];
	if (block === undefined) throw new Error(`${selector} sets no palette`);

	const colors = new Map<string, Color>();
	for (const match of block.matchAll(/--terminal-([\w-]+): oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/g))
		colors.set(
			String(match[1]),
			toLinear(Number(match[2]), Number(match[3]), Number(match[4])),
		);

	return (role: string) => {
		const color = colors.get(role);
		if (color === undefined) throw new Error(`${selector} has no --terminal-${role}`);
		return color;
	};
}

const clip = (channel: number) => Math.min(1, Math.max(0, channel));

/** Oklch to linear sRGB, by the matrices in CSS Color 4, clipped to the gamut. */
function toLinear(lightness: number, chroma: number, hue: number): Color {
	const a = chroma * Math.cos((hue * Math.PI) / 180);
	const b = chroma * Math.sin((hue * Math.PI) / 180);
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;

	return [
		clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
	];
}

const encode = (linear: number) =>
	linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
const decode = (encoded: number) =>
	encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;

/** `color` at `alpha` over `base`, blended in encoded sRGB as a browser does. */
function over(color: Color, alpha: number, base: Color): Color {
	const blend = (index: 0 | 1 | 2) =>
		decode(encode(color[index]) * alpha + encode(base[index]) * (1 - alpha));
	return [blend(0), blend(1), blend(2)];
}

const luminance = ([red, green, blue]: Color) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;

function ratio(one: Color, other: Color) {
	const [low, high] = [luminance(one), luminance(other)].toSorted((a, b) => a - b);
	return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

const themes = [
	["light", paletteIn(":root")],
	["dark", paletteIn(".dark")],
] as const;

it.each(themes)("keeps %s text at 4.5:1 on every surface it sits on", (_, color) => {
	const surface = color("surface");
	const accent = color("accent");

	for (const role of ["ink", "dim", "accent", "danger", "warning", "info"])
		for (const base of ["surface", "raised", "screen"])
			expect.soft(ratio(color(role), color(base)), `${role} on ${base}`).toBeGreaterThan(4.5);

	for (const role of ["blue", "magenta"])
		expect.soft(ratio(color(role), color("screen")), role).toBeGreaterThan(4.5);

	expect.soft(ratio(color("on-accent"), accent), "Run").toBeGreaterThan(4.5);
	expect
		.soft(
			ratio(over(color("on-accent"), 0.9, surface), over(accent, 0.9, surface)),
			"Run, hovered",
		)
		.toBeGreaterThan(4.5);
	expect
		.soft(ratio(color("dim"), over(accent, 0.15, surface)), "a chip's remove button")
		.toBeGreaterThan(4.5);
	for (const tint of [0.15, 0.2])
		expect
			.soft(ratio(accent, over(accent, tint, surface)), `accent on its ${tint} tint`)
			.toBeGreaterThan(4.5);
});

// The tagline is large text, for which WCAG asks 3:1.
it.each(themes)("keeps %s unlit tagline words at 3:1", (_, color) => {
	const strength = css.match(/\.tagline-word \{[^}]*var\(--terminal-ink\) (\d+)%/)?.[1];
	const unlit = over(color("ink"), Number(strength) / 100, color("surface"));

	expect(ratio(unlit, color("surface"))).toBeGreaterThan(3);
});
