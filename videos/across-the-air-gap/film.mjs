import * as THREE from "three";

import { createGuest, createPackall } from "../src/characters.mjs";
import { createWorld } from "./set.mjs";
import { shots } from "./shots.mjs";

const session = await (await fetch(new URL("./session.json", import.meta.url))).json();

/** When each recorded command types and prints. The text comes from the recording alone. */
const pace = (steps, timing) =>
	timing.map(([index, at, typing, printing]) => ({ ...steps[index], at, typing, printing }));

const ONLINE = pace(session.online, [
	[0, 8.1, 1.7, 1.9],
	[1, 12.3, 0.4, 0.3],
]);
const EMPTY = pace(session.isolated, [
	[0, 3.9, 0.45, 0.1],
	[1, 4.75, 0.25, 0.1],
	[2, 5.3, 0.3, 0.1],
]);
const INSTALL = pace(session.isolated, [
	[3, 18.8, 0.7, 0.3],
	[4, 20.2, 0.35, 0.1],
	[5, 20.8, 1.1, 0.7],
]);
const RUN = pace(session.isolated, [
	[6, 24.3, 0.3, 0.1],
	[7, 25.1, 0.25, 0.2],
]);

const NIGHT = {
	environment: 0.3,
	exposure: 0.85,
	sky: ["#c9d3ff", "#4c4a78", 0.95],
	key: ["#ffe3bd", 2.9],
	rim: ["#8fa8ff", 1.8],
	from: [-5, 10, 9],
	reach: 11,
};

export function createFilm({ scene, camera, lights }) {
	scene.background = new THREE.Color("#343f8a");
	const world = createWorld();
	const cast = { packall: createPackall(), neighbor: createGuest(1) };
	scene.add(world.root, cast.packall.root, cast.neighbor.root);

	function draw(shot, t, k) {
		cast.packall.root.visible = false;
		cast.neighbor.root.visible = false;
		world.drive.visible = false;
		world.pose(t);
		world.online.draw(ONLINE, t);
		world.isolated.draw(t < 14 ? EMPTY : t < 24.1 ? INSTALL : RUN, t);
		shot.draw({ camera, cast, world, t, k });
		lights.set(NIGHT, 0);
	}

	return { shots, draw, overlay };
}

/** Names the simulation on every shot of the isolated machine, and the cut waits on every screen. */
function overlay(context, shot) {
	const isIsolated = ["empty-caches", "install", "run"].includes(shot.id);
	if (!isIsolated && shot.id !== "pack") {
		return;
	}
	const text = isIsolated
		? "Simulated air gap. Real output, waits shortened"
		: "Real output, waits shortened";
	context.font = '500 28px "Fredoka"';
	context.textAlign = "right";
	context.textBaseline = "middle";
	const width = context.measureText(text).width;
	context.fillStyle = "rgb(255 213 74 / 0.95)";
	context.beginPath();
	context.roundRect(1782 - width - 40, 20, width + 40, 44, 22);
	context.fill();
	context.fillStyle = "#1a1420";
	context.fillText(text, 1762, 43);
	context.textAlign = "left";
}
