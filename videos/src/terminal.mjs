import * as THREE from "three";

import { clamp } from "./math.mjs";

const WIDTH = 1920;
const HEIGHT = 1200;
const COLUMNS = 70;
const ROWS = 15;
const GREEN = "\u001B[32m";
const RESET = "\u001B[39m";
const INK = { text: "#dfe4ec", dim: "#aab4c5", green: "#4fd589", red: "#ff8f86" };

/** Breaks a command where a shell would accept a line continuation. */
function wrapCommand(command) {
	const lines = [""];
	for (const word of command.split(" ")) {
		const next = lines.at(-1) === "" ? word : `${lines.at(-1)} ${word}`;
		if (next.length > COLUMNS - 4) {
			lines[lines.length - 1] += " \\";
			lines.push(`  ${word}`);
		} else {
			lines[lines.length - 1] = next;
		}
	}
	return lines;
}

const wrapOutput = (line) =>
	line.replaceAll("\t", "  ").match(new RegExp(`.{1,${COLUMNS}}`, "g")) ?? [""];

/**
 * The lines on screen at `t`. A step types its command from `at` over `typing` seconds, then
 * prints its recorded output over `printing` seconds.
 */
function visibleLines(steps, t) {
	const lines = [];
	for (const { command, output, status, at, typing, printing } of steps) {
		if (t <= at) {
			break;
		}
		let budget = Math.ceil(clamp((t - at) / typing) * command.length * 1.1);
		for (const [index, line] of wrapCommand(command).entries()) {
			if (budget <= 0) {
				break;
			}
			lines.push({ prompt: index === 0, text: line.slice(0, budget), color: INK.text });
			budget -= line.length;
		}
		if (t < at + typing + 0.12) {
			lines.at(-1).cursor = true;
			break;
		}
		const printed = output.split("\n").flatMap(wrapOutput);
		const shown = Math.ceil(clamp((t - at - typing - 0.12) / printing) * printed.length);
		for (const text of printed.slice(0, output === "" ? 0 : shown)) {
			lines.push({ text, color: status === 0 ? INK.dim : INK.red });
		}
	}
	return lines.slice(-ROWS);
}

/** A canvas that a mesh wears as a screen. `clear` paints the background and the title bar. */
export function createPage() {
	const canvas = document.createElement("canvas");
	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	const context = canvas.getContext("2d");
	// Any spacing turns off ligatures, which would draw `==` as one long sign.
	context.letterSpacing = "0.02px";
	const map = new THREE.CanvasTexture(canvas);
	map.colorSpace = THREE.SRGBColorSpace;
	map.anisotropy = 16;
	const material = new THREE.MeshBasicMaterial({ map, toneMapped: false });

	function clear(title) {
		context.fillStyle = "#0f1218";
		context.fillRect(0, 0, WIDTH, HEIGHT);
		context.fillStyle = "#1b202a";
		context.fillRect(0, 0, WIDTH, 84);
		context.textBaseline = "middle";
		context.font = '500 34px "JetBrains Mono"';
		context.fillStyle = INK.dim;
		context.fillText(title, 56, 44);
		map.needsUpdate = true;
	}
	return { context, material, clear };
}

export function createTerminal(title) {
	const { context, material, clear } = createPage();

	function draw(steps, t) {
		clear(title);
		context.font = '500 42px "JetBrains Mono"';
		for (const [row, line] of visibleLines(steps, t).entries()) {
			const y = 138 + row * 56;
			let x = 56;
			if (line.prompt) {
				context.fillStyle = INK.green;
				context.fillText("$", x, y);
			}
			x += line.prompt ? 50 : 0;
			// The only escapes in the recording are green and its reset.
			const parts = line.text.replaceAll(RESET, GREEN).split(GREEN);
			for (const [index, part] of parts.entries()) {
				const isGreen = index % 2 === 1;
				context.fillStyle = isGreen ? INK.green : line.color;
				context.fillText(part, x, y);
				x += context.measureText(part).width;
			}
			if (line.cursor) {
				context.fillStyle = INK.green;
				context.fillRect(x + 4, y - 23, 22, 46);
			}
		}
	}
	return { material, draw };
}
