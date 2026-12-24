import { smooth } from "../src/math.mjs";
import { createPage } from "../src/terminal.mjs";

const INK = { text: "#dfe4ec", dim: "#7d8798", string: "#8fd6a8" };

/** A read-only code view. Each highlight marks the lines that match `on` from `from` to `to`. */
export function createEditor() {
	const { context, material, clear } = createPage();

	function draw({ title, lines, highlights }, t) {
		clear(title);
		for (const { on, from, to } of highlights) {
			const strength = Math.min(smooth(t, from, from + 0.25), 1 - smooth(t, to - 0.25, to));
			context.fillStyle = `rgb(255 213 74 / ${0.24 * strength})`;
			for (const [row, line] of lines.entries()) {
				if (on.test(line)) {
					context.fillRect(0, 110 + row * 56, 1920, 56);
				}
			}
		}
		context.font = '500 40px "JetBrains Mono"';
		for (const [row, line] of lines.entries()) {
			context.fillStyle = INK.dim;
			context.textAlign = "right";
			context.fillText(String(row + 1), 92, 139 + row * 56);
			context.textAlign = "left";
			let x = 128;
			for (const part of line.split(/("[^"]*")/)) {
				context.fillStyle = part.startsWith('"') ? INK.string : INK.text;
				context.fillText(part, x, 139 + row * 56);
				x += context.measureText(part).width;
			}
		}
	}
	return { material, draw };
}

/** The fields of the recorded manifest the film talks about, with `…` where it leaves some out. */
export const excerpt = (packages) =>
	packages.flatMap(({ ecosystem, name, version, reasons, files }) => [
		`{ "ecosystem": "${ecosystem}", "name": "${name}",`,
		`  "version": "${version}", …`,
		`  "reasons": ["${reasons.join('", "')}"],`,
		`  "files": [{ "filename": "${files[0].filename}", … }] },`,
	]);
