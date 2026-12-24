import * as THREE from "three";

import { createImaginedPlugin, createNpm, createPackall, createPypi } from "../src/characters.mjs";
import { createTerminal } from "../src/terminal.mjs";
import { createEditor, excerpt } from "./editor.mjs";
import { createWorld } from "./set.mjs";
import { shots } from "./shots.mjs";

const read = async (path) => (await fetch(new URL(path, import.meta.url))).text();
const session = JSON.parse(await read("./session.json"));
const hostSource = await read("./host/host.mjs");

const [files, bundle, list] = session.project;
const [route] = session.host;
const FILES = [{ ...files, at: 2.7, typing: 0.8, printing: 0.2 }];
const PACK = [
	{ ...bundle, at: 7.7, typing: 2.8, printing: 2.6 },
	{ ...list, at: 14.7, typing: 0.6, printing: 0.2 },
];
const ROUTE = [{ ...route, at: 38.6, typing: 1.3, printing: 0.6 }];

const MANIFEST = {
	title: "mixed/bundle-manifest.json · excerpt",
	lines: excerpt(session.packages),
	highlights: [
		{ on: /"name"|"filename"/, from: 22.8, to: 25.5 },
		{ on: /"reasons"/, from: 25.8, to: 29.8 },
	],
};
const HOST = {
	title: "host.mjs",
	lines: hostSource.trimEnd().replaceAll("\t", "  ").split("\n"),
	highlights: [
		{ on: /npmPlugin|pypiPlugin/, from: 30, to: 33.1 },
		{ on: /acmePlugin/, from: 33.4, to: 38.8 },
	],
};

const STUDIO = {
	environment: 0.32,
	exposure: 0.8,
	sky: ["#fff3df", "#8a6a55", 0.9],
	key: ["#ffe9c9", 2.6],
	rim: ["#9fd8ff", 0.25],
	from: [-5, 9, 9],
	reach: 9,
};

export function createFilm({ scene, camera, lights }) {
	scene.background = new THREE.Color("#1f4a4d");
	const terminal = createTerminal("weather-station");
	const hostTerminal = createTerminal("host example");
	const editor = createEditor();
	const world = createWorld();
	const cast = {
		npm: createNpm(),
		packall: createPackall(),
		pypi: createPypi(),
		plugin: createImaginedPlugin(),
	};
	const actors = Object.values(cast);
	scene.add(world.root, ...actors.map(({ root }) => root));

	/** What the big screen shows in each shot. In `join` it keeps the routed packages. */
	const screens = {
		project: [terminal, FILES],
		pack: [terminal, PACK],
		crate: [terminal, PACK],
		manifest: [editor, MANIFEST],
		host: [editor, HOST],
		route: [hostTerminal, ROUTE],
		join: [hostTerminal, ROUTE],
	};

	function draw(shot, t, k) {
		for (const { root } of actors) {
			root.visible = false;
		}
		world.clearFloor();
		const [page, content] = screens[shot.id];
		page.draw(content, t);
		world.panel.material = page.material;
		shot.draw({ camera, cast, world, t, k });
		lights.set(STUDIO, 0);
	}
	return { shots, draw, overlay };
}

const NOTES = {
	pack: "Real output, waits shortened",
	host: "acme is an example, not a real plugin",
	route: "acme is an example, not a real plugin",
	join: "“your plugin” is an example",
};

function overlay(context, shot) {
	const text = NOTES[shot.id];
	if (text === undefined) {
		return;
	}
	context.font = '500 28px "Fredoka"';
	context.textAlign = "right";
	context.textBaseline = "middle";
	const width = context.measureText(text).width;
	context.fillStyle = "rgb(255 213 74 / 0.95)";
	context.beginPath();
	context.roundRect(1746 - width - 40, 32, width + 40, 44, 22);
	context.fill();
	context.fillStyle = "#1a1420";
	context.fillText(text, 1726, 55);
	context.textAlign = "left";
}
