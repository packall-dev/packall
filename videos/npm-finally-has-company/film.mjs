import * as THREE from "three";

import { createImaginedPlugin, createNpm, createPypi } from "../src/characters.mjs";
import { lerp, pop, smooth } from "../src/math.mjs";
import { createPlaces } from "./set.mjs";
import { NOTIFIED, shots } from "./shots.mjs";

const LIGHTS = {
	playground: {
		background: "#8b9fae",
		environment: 0.3,
		exposure: 0.78,
		sky: ["#c3d5e4", "#6d7680", 1],
		key: ["#dfe8f5", 1.5],
		rim: ["#9fb8d8", 1.2],
		from: [-6, 10, 8],
		reach: 10,
	},
	pool: {
		background: "#a9bcc4",
		environment: 0.3,
		exposure: 0.76,
		sky: ["#d7e3ea", "#8fb0b8", 0.9],
		key: ["#fff1da", 2.1],
		rim: ["#b9d4e8", 0.9],
		from: [-7, 11, 5],
		reach: 10,
	},
	window: {
		background: "#26344a",
		environment: 0.24,
		exposure: 0.95,
		sky: ["#c9d3ea", "#6d5a5e", 1],
		key: ["#ffe2c2", 1.9],
		rim: ["#ffb46a", 3],
		from: [-4, 7, 9],
		reach: 8,
	},
	floor: {
		background: "#120f26",
		environment: 0.35,
		exposure: 0.88,
		sky: ["#d9ccff", "#5b3f86", 0.7],
		key: ["#fff0dc", 2.7],
		rim: ["#ff8fd0", 2.2],
		from: [-3, 8, 9],
		reach: 9,
	},
};

export function createFilm({ scene, camera, lights }) {
	const places = createPlaces();
	const cast = { npm: createNpm(), pypi: createPypi(), plugin: createImaginedPlugin() };
	const sets = Object.entries(places);
	const actors = Object.values(cast);
	scene.add(...sets.map(([, { root }]) => root), ...actors.map(({ root }) => root));
	scene.background = new THREE.Color();

	function draw(shot, t, k) {
		for (const { root } of actors) {
			root.visible = false;
		}
		for (const [name, { root }] of sets) {
			root.visible = name === shot.place;
		}
		scene.background.set(LIGHTS[shot.place].background);
		shot.draw({ camera, cast, places, t, k });
		lights.set(LIGHTS[shot.place], 0);
	}
	return { shots, draw, overlay };
}

function overlay(context, shot, t) {
	context.save();
	if (shot.id === "window" && t > NOTIFIED) {
		drawNotification(context, t);
	}
	if (shot.id === "together") {
		context.globalAlpha = smooth(t, shot.to - 3.6, shot.to - 3.3);
		context.font = '500 40px "Fredoka"';
		context.textAlign = "center";
		context.textBaseline = "middle";
		context.fillStyle = "rgb(18 14 22 / 0.8)";
		context.beginPath();
		context.roundRect(1032, 938, 640, 76, 38);
		context.fill();
		context.fillStyle = "#ffffff";
		context.fillText("“your plugin” is an example", 1352, 978);
	}
	context.restore();
}

function drawNotification(context, t) {
	const k = pop(t, NOTIFIED, NOTIFIED + 0.35);
	context.translate(960, lerp(-140, 150, k));
	context.shadowColor = "rgb(0 0 0 / 0.45)";
	context.shadowBlur = 40;
	context.fillStyle = "#f6f7fa";
	context.beginPath();
	context.roundRect(-430, -84, 860, 168, 44);
	context.fill();
	context.shadowBlur = 0;
	context.fillStyle = "#3f7fc4";
	context.beginPath();
	context.roundRect(-394, -54, 108, 108, 30);
	context.fill();
	context.fillStyle = "#ffd54a";
	context.font = '800 64px "JetBrains Mono"';
	context.textAlign = "center";
	context.textBaseline = "middle";
	context.fillText("Py", -340, 4);
	context.textAlign = "left";
	context.fillStyle = "#171b24";
	context.font = '600 56px "Fredoka"';
	context.fillText("PyPI joined Packall", -250, -22);
	context.fillStyle = "#667085";
	context.font = '500 38px "Fredoka"';
	context.fillText("Experimental support", -250, 36);
}
