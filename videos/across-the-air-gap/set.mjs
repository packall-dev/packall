import * as THREE from "three";

import { box } from "../src/characters.mjs";
import { add, chrome, glow, label, matte, toy } from "../src/materials.mjs";
import { random } from "../src/math.mjs";
import { createTerminal } from "../src/terminal.mjs";
import { bend, createTube } from "../src/tube.mjs";

/** The islands sit at `-APART` and `APART`, and the gap between them runs from -2 to 2. */
export const APART = 5;
export const SCREEN = { y: 2.35, z: -0.72, width: 2.72, height: 1.7 };

function createIsland(x, grass, terminal) {
	const island = new THREE.Group();
	island.position.x = x;
	add(island, box(6, 0.5, 5, 0.22), toy(grass, { roughness: 0.8 }), [0, -0.25, 0]);
	const rock = matte("#5a5470", { flatShading: true });
	for (let i = 0; i < 9; i++) {
		const size = 1.1 + random(i + x) * 1.1;
		add(
			island,
			new THREE.ConeGeometry(size, 2.2 + random(i + 3) * 2.6, 6),
			rock,
			[(random(i + 11) - 0.5) * 3.7, -1.5 - random(i + 3), (random(i + 21) - 0.5) * 2.8],
			[Math.PI, i, 0],
		);
	}
	const wood = toy("#a86a43", { roughness: 0.6 });
	add(island, box(3.8, 0.16, 1.5, 0.06), wood, [0, 1.15, -0.7]);
	for (const side of [-1, 1]) {
		add(island, box(0.16, 1.1, 1.2, 0.05), wood, [side * 1.65, 0.56, -0.7]);
	}
	const shell = toy("#e9e4da", { roughness: 0.4 });
	add(island, box(3, 1.98, 0.3, 0.1), shell, [0, SCREEN.y, -0.9]);
	add(island, box(0.5, 0.4, 0.3, 0.06), shell, [0, 1.4, -0.95]);
	add(island, box(1.4, 0.08, 0.7, 0.04), shell, [0, 1.26, -0.85]);
	add(island, box(1.7, 0.08, 0.5, 0.04), shell, [0, 1.27, -0.2]);
	const panel = new THREE.Mesh(
		new THREE.PlaneGeometry(SCREEN.width, SCREEN.height),
		terminal.material,
	);
	panel.position.set(0, SCREEN.y, SCREEN.z);
	island.add(panel);
	return island;
}

function sign(text, color, back) {
	const board = new THREE.Group();
	add(board, box(2.3, 0.62, 0.1, 0.05), toy(back));
	const lettering = label(text, { width: 2.2, height: 0.5, color, weight: 700, scale: 0.66 });
	lettering.position.z = 0.06;
	board.add(lettering);
	return board;
}

export function createWorld() {
	const root = new THREE.Group();
	const online = createTerminal("connected machine");
	const isolated = createTerminal("isolated machine · no network");
	root.add(createIsland(-APART, "#7fb36a", online), createIsland(APART, "#8b93b5", isolated));

	const cords = [
		{ name: "npm", color: "#d9403f", x: -6.3 },
		{ name: "PyPI", color: "#3f7fc4", x: -3.7 },
	].map(({ name, color, x }) => {
		const cord = createTube(toy(color));
		root.add(cord);
		const top = new THREE.Vector3(x * 1.05 - 0.4, 7.4, -3.4);
		const middle = new THREE.Vector3(x, 4.4, -2.6);
		const plug = new THREE.Vector3(x < -5 ? -5.5 : -4.5, 3.2, -1);
		bend(cord, top, middle, plug, 0.07);
		const board = sign(name, "#ffffff", color);
		board.position.set(x, 4.55, -1.6);
		root.add(board);
		const parcels = Array.from({ length: 5 }, () =>
			add(root, box(0.26, 0.26, 0.26, 0.04), toy(color)),
		);
		return { path: new THREE.QuadraticBezierCurve3(top, middle, plug), parcels };
	});

	const cut = createTube(toy("#4b5068"));
	root.add(cut);
	bend(
		cut,
		new THREE.Vector3(5, 3.1, -1),
		new THREE.Vector3(5.1, 4.6, -1.2),
		new THREE.Vector3(6.3, 4.3, -0.9),
		0.07,
	);
	for (let i = 0; i < 3; i++) {
		add(root, box(0.02, 0.2, 0.02, 0.008), chrome, [6.36 + i * 0.045, 4.2, -0.88], [0, 0, 0.6]);
	}
	const warning = sign("NO NETWORK", "#ffd54a", "#343a52");
	warning.position.set(3.7, 4.05, -1);
	warning.rotation.z = 0.04;
	root.add(warning);

	const stars = new THREE.InstancedMesh(
		new THREE.IcosahedronGeometry(0.05, 0),
		glow("#ffffff", 0.9),
		260,
	);
	const matrix = new THREE.Matrix4();
	for (let i = 0; i < 260; i++) {
		const size = 0.4 + random(i + 7) * 1.4;
		matrix.makeScale(size, size, size);
		matrix.setPosition(
			(random(i) - 0.5) * 60,
			(random(i + 300) - 0.42) * 34,
			-16 - random(i + 600) * 12,
		);
		stars.setMatrixAt(i, matrix);
	}
	stars.frustumCulled = false;
	root.add(stars);

	const drive = new THREE.Group();
	add(drive, box(0.92, 0.42, 0.24, 0.08), toy("#ffd54a"));
	add(drive, box(0.32, 0.3, 0.14, 0.02), chrome, [0.6, 0, 0]);
	for (const side of [-1, 1]) {
		const tag = label("mixed/", {
			width: 0.8,
			height: 0.3,
			color: "#1b2430",
			font: "JetBrains Mono",
			weight: 800,
			scale: 0.72,
		});
		tag.position.z = side * 0.125;
		tag.rotation.y = side < 0 ? Math.PI : 0;
		drive.add(tag);
	}
	root.add(drive);

	function pose(t) {
		for (const { path, parcels } of cords) {
			for (const [index, parcel] of parcels.entries()) {
				const k = (t * 0.45 + index / parcels.length) % 1;
				path.getPoint(k, parcel.position);
				parcel.rotation.set(t * 2 + index, t + index, 0);
			}
		}
	}
	return { root, online, isolated, drive, pose };
}
