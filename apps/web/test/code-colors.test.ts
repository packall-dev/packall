import { highlight } from "fumadocs-core/highlight";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { codeColors } from "../src/configs/code-colors.config.ts";

// The lightest dark surface and the darkest light one that a code block sits on:
// `--color-fd-secondary`, behind a block in a tab. Other blocks sit on `--color-fd-card`.
const surfaces = { light: "#ededed", dark: "#212121" };

const samples = {
	ts: 'import { a } from "b";\n/** Doc. @param x y */\nexport const f = (x: string): number => /a+/.test(x) ? 1 : null; // note\nclass A<T> extends B { readonly c = `${this.d}`; }',
	bash: "# note\npackall react@^19 --out ./out && echo \"$HOME\" | tar -tzf - > 'a b'",
	json: '{ "a": [1, true, null, "b"] }',
	ini: "; note\n[section]\nkey=value",
	diff: "- old\n+ new",
};

function luminance(hex: string) {
	const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
		const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
		return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function ratio(one: string, other: string) {
	const [low = 0, high = 0] = [luminance(one), luminance(other)].toSorted((a, b) => a - b);
	return (high + 0.05) / (low + 0.05);
}

// The first case loads Shiki's languages and themes, which is slow on a busy machine.
it.each(Object.entries(samples))(
	"keeps %s code at 4.5:1 in both themes",
	{ timeout: 30_000 },
	async (lang, code) => {
		const html = renderToStaticMarkup(
			await highlight(code, { lang, defaultColor: false, ...codeColors }),
		);

		for (const [theme, surface] of Object.entries(surfaces)) {
			const colors = new Set(
				html.match(new RegExp(`(?<=--shiki-${theme}:)#[0-9a-f]{6}`, "gi")),
			);
			expect(colors.size).toBeGreaterThan(1);
			for (const color of colors)
				expect.soft(ratio(color, surface), `${color} in ${theme}`).toBeGreaterThan(4.5);
		}
	},
);
