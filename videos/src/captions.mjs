import { clamp, lerp, pop, smooth } from "./math.mjs";

const SPEAKERS = {
	officiant: { name: "Officiant", color: "#ffe3b0" },
	npm: { name: "npm", color: "#ff8f86" },
	pypi: { name: "PyPI", color: "#8fc3ff" },
	packall: { name: "Packall", color: "#7fe9ae" },
};

function seconds(stamp) {
	const [minutes, rest] = stamp.split(":");
	return Number(minutes) * 60 + Number(rest);
}

export function parseCaptions(source) {
	return source
		.split(/\r?\n\r?\n/)
		.filter((block) => block.includes("-->"))
		.map((block) => {
			const [timing, ...lines] = block.trim().split(/\r?\n/);
			const [from, to] = timing.split(" --> ").map(seconds);
			const [, voice, text] = /^<v ([^>]+)>(.*)$/.exec(lines.join(" "));
			return { from, to, voice, text };
		});
}

export function drawCaptions(context, cues, t) {
	for (const cue of cues) {
		if (t < cue.from || t >= cue.to) {
			continue;
		}
		context.save();
		const painter =
			{ title, shout, card, wordmark, narration, footnote, link }[cue.voice] ?? line;
		painter(context, cue, t, cues);
		context.restore();
	}
}

const fade = (cue, t, length = 0.18) =>
	Math.min(smooth(t, cue.from, cue.from + length), 1 - smooth(t, cue.to - length, cue.to));

function line(context, cue, t) {
	const speaker = SPEAKERS[cue.voice];
	context.globalAlpha = fade(cue, t, 0.12);
	context.font = '600 58px "Fredoka"';
	context.textBaseline = "middle";
	const width = context.measureText(cue.text).width;
	context.font = '600 36px "Fredoka"';
	const nameWidth = context.measureText(speaker.name).width;
	const x = 960 - width / 2;
	context.fillStyle = "rgb(18 14 22 / 0.78)";
	context.beginPath();
	context.roundRect(x - 40, 894, width + 80, 104, 30);
	context.fill();
	context.fillStyle = speaker.color;
	context.beginPath();
	context.roundRect(x - 16, 862, nameWidth + 40, 54, 27);
	context.fill();
	context.fillStyle = "#1a1420";
	context.fillText(speaker.name, x + 4, 891);
	context.font = '600 58px "Fredoka"';
	context.fillStyle = "#ffffff";
	context.fillText(cue.text, x, 954);
}

function narration(context, cue, t) {
	context.globalAlpha = fade(cue, t, 0.15);
	context.font = '600 58px "Fredoka"';
	context.textAlign = "center";
	context.textBaseline = "middle";
	const width = context.measureText(cue.text).width;
	context.fillStyle = "rgb(18 14 22 / 0.86)";
	context.beginPath();
	context.roundRect(960 - width / 2 - 44, 900, width + 88, 104, 30);
	context.fill();
	context.fillStyle = "#ffffff";
	context.fillText(cue.text, 960, 954);
}

function footnote(context, cue, t) {
	context.globalAlpha = smooth(t, cue.from, cue.from + 0.3);
	context.textAlign = "center";
	context.fillStyle = "#9aa4b5";
	context.font = '400 38px "Fredoka"';
	context.fillText(cue.text, 960, 860);
}

/** Sits under the lines of the card on screen with it. */
function link(context, cue, t, cues) {
	const behind = cues.find(({ voice, to }) => voice === "card" && to === cue.to);
	const rows = cardLines(behind).length;
	context.globalAlpha = smooth(t, cue.from, cue.from + 0.3);
	context.textAlign = "center";
	context.textBaseline = "middle";
	context.fillStyle = "#4fd589";
	context.font = '500 60px "JetBrains Mono"';
	context.fillText(cue.text, 960, 480 + rows * 160);
}

function title(context, cue, t) {
	context.globalAlpha = fade(cue, t, 0.35);
	context.textAlign = "center";
	context.shadowColor = "rgb(40 14 10 / 0.75)";
	context.shadowBlur = 34;
	context.fillStyle = "#ffffff";
	context.font = '500 46px "Fredoka"';
	context.fillText("The wedding of", 960, 806);
	context.font = '700 104px "Fredoka"';
	context.fillText("packall & npm", 960, 914);
}

function shout(context, cue, t) {
	const size = pop(t, cue.from, cue.from + 0.22);
	const shake = clamp(1 - (t - cue.from) / 0.7) * 12;
	context.globalAlpha = 1 - smooth(t, cue.to - 0.1, cue.to);
	context.translate(960 + Math.sin(t * 90) * shake, 880 + Math.cos(t * 77) * shake);
	context.rotate(-0.05);
	context.scale(size, size);
	context.textAlign = "center";
	context.textBaseline = "middle";
	context.font = '700 218px "Fredoka"';
	context.lineJoin = "round";
	context.lineWidth = 46;
	context.strokeStyle = "#1d3a5c";
	context.strokeText(cue.text, 0, 0);
	context.lineWidth = 20;
	context.strokeStyle = "#ffffff";
	context.strokeText(cue.text, 0, 0);
	context.fillStyle = "#ffd54a";
	context.fillText(cue.text, 0, 0);
}

function backdrop(context) {
	context.fillStyle = "#0f1218";
	context.fillRect(0, 0, 1920, 1080);
}

const cardLines = (cue) => cue.text.split(/(?<=\.) /);

function card(context, cue, t) {
	backdrop(context);
	context.textAlign = "center";
	context.textBaseline = "middle";
	context.fillStyle = "#f3f5f8";
	context.font = '600 128px "Fredoka"';
	for (const [index, text] of cardLines(cue).entries()) {
		const at = cue.from + 0.05 + index * 0.45;
		const y = 460 + index * 160;
		const k = smooth(t, at, at + 0.3);
		context.globalAlpha = k;
		context.fillText(text, 960, lerp(y + 26, y, k));
	}
}

/** The site's logo: the crate as a stroke, then the name in the terminal's font. */
function wordmark(context, cue, t) {
	backdrop(context);
	const k = pop(t, cue.from, cue.from + 0.35);
	context.translate(960, 540);
	context.scale(lerp(0.86, 1, k), lerp(0.86, 1, k));
	context.font = '500 190px "JetBrains Mono"';
	context.letterSpacing = "-5px";
	context.textBaseline = "middle";
	const width = context.measureText(cue.text).width;
	const left = -(width + 240) / 2;
	context.fillStyle = "#f3f5f8";
	context.fillText(cue.text, left + 240, 0);
	context.translate(left, -96);
	context.scale(8, 8);
	context.strokeStyle = "#4fd589";
	context.lineWidth = 2;
	context.lineCap = "round";
	context.lineJoin = "round";
	context.stroke(new Path2D("M12 2 20.66 7 20.66 17 12 22 3.34 17 3.34 7Z"));
	context.stroke(new Path2D("M12 12 3.34 7M12 12 20.66 7M12 12v10"));
}
