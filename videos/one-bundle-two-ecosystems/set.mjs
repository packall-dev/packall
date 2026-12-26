import * as THREE from "three";

import { box } from "../src/characters.mjs";
import { add, glow, label, matte, toy } from "../src/materials.mjs";
import { arc, lerp, random } from "../src/math.mjs";

export const SCREEN = { y: 2.75, z: -0.9, width: 5.44, height: 3.4 };
export const CRATE = [0, 0, 1.9];

/** Each parcel is one package in the recorded bundle, and leaves the hands of its ecosystem. */
const PARCELS = [
	{ from: -2.5, at: 18.5, text: ".tgz", color: "#d9403f" },
	{ from: 2.5, at: 19, text: ".whl", color: "#3f7fc4" },
	{ from: 2.5, at: 19.5, text: ".whl", color: "#3f7fc4" },
];

function createParcel({ text, color }) {
	const parcel = new THREE.Group();
	add(parcel, box(0.5, 0.42, 0.42, 0.05), toy(color));
	const tag = label(text, {
		width: 0.46,
		height: 0.24,
		color: "#ffffff",
		font: "JetBrains Mono",
		weight: 800,
	});
	tag.position.z = 0.216;
	parcel.add(tag);
	return parcel;
}

function createCrate() {
	const crate = new THREE.Group();
	const card = toy("#e0b368", { roughness: 0.8 });
	add(crate, box(1.5, 0.06, 1, 0.02), card, [0, 0.03, 0]);
	for (const side of [-1, 1]) {
		add(crate, box(1.5, 0.72, 0.06, 0.02), card, [0, 0.36, side * 0.5]);
		add(crate, box(0.06, 0.72, 1, 0.02), card, [side * 0.74, 0.36, 0]);
	}
	const tag = label("mixed/", {
		width: 1.2,
		height: 0.42,
		color: "#33240f",
		font: "JetBrains Mono",
		weight: 800,
	});
	tag.position.set(0, 0.36, 0.536);
	crate.add(tag);
	return crate;
}

function createStudio() {
	const studio = new THREE.Group();
	for (let i = 0; i < 26; i++) {
		const tone = ["#c98f5c", "#bf8451", "#d09a68"][Math.floor(random(i) * 3)];
		add(studio, box(0.86, 0.2, 16, 0.02), matte(tone), [(i - 12.5) * 0.88, -0.1, 2]);
	}
	const wall = add(studio, new THREE.BoxGeometry(30, 14, 0.3), matte("#2f6f73"), [0, 6, -3.2]);
	wall.castShadow = false;
	add(studio, box(30, 0.4, 0.2, 0.05), toy("#e9e4da"), [0, 0.2, -3]);
	const wood = toy("#a86a43");
	for (const side of [-1, 1]) {
		for (const y of [1.7, 3.3]) {
			add(studio, box(2.6, 0.12, 0.8, 0.04), wood, [side * 5.2, y, -2.6]);
			for (let i = 0; i < 4; i++) {
				const size = 0.36 + random(i + y * 7 + side) * 0.26;
				const color = ["#d9403f", "#3f7fc4", "#ffd54a", "#4fd589"][
					(i + Math.round(y) + side + 1) % 4
				];
				add(studio, box(size, size, size, 0.05), toy(color), [
					side * 5.2 - 0.95 + i * 0.62,
					y + 0.06 + size / 2,
					-2.6,
				]);
			}
		}
		add(studio, new THREE.CylinderGeometry(0.02, 0.02, 3, 8), matte("#23262f"), [
			side * 3.9,
			6.4,
			-0.4,
		]);
		add(studio, new THREE.ConeGeometry(0.5, 0.42, 28, 1, true), toy("#ffd54a"), [
			side * 3.9,
			4.9,
			-0.4,
		]);
		add(studio, new THREE.SphereGeometry(0.17, 20, 14), glow("#fff1cc", 1.5), [
			side * 3.9,
			4.76,
			-0.4,
		]);
	}
	return studio;
}

export function createWorld() {
	const root = createStudio();
	const shell = toy("#e9e4da", { roughness: 0.4 });
	add(root, box(5.9, 3.86, 0.24, 0.12), shell, [0, SCREEN.y, SCREEN.z - 0.14]);
	for (const side of [-1, 1]) {
		add(root, box(0.16, 1.2, 0.16, 0.04), shell, [side * 2, 0.5, SCREEN.z - 0.2]);
		add(root, box(0.3, 0.1, 1.2, 0.04), shell, [side * 2, 0.05, SCREEN.z - 0.1]);
	}
	const panel = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.width, SCREEN.height));
	panel.position.set(0, SCREEN.y, SCREEN.z);
	root.add(panel);

	const crate = createCrate();
	crate.position.set(...CRATE);
	root.add(crate);
	const parcels = PARCELS.map((spec) => {
		const parcel = createParcel(spec);
		root.add(parcel);
		return { spec, parcel };
	});

	/** Throws each parcel into the crate at its own second. */
	function pack(t) {
		crate.visible = true;
		for (const [index, { parcel, spec }] of parcels.entries()) {
			const { from, at } = spec;
			const k = Math.min(Math.max((t - at) / 0.6, 0), 1);
			parcel.visible = t >= at - 0.4;
			parcel.position.set(
				lerp(from * 0.86, (index - 1) * 0.46, k),
				lerp(1.55, 0.52, k) + arc(t, at, at + 0.6) * 1.1,
				lerp(1.55, CRATE[2], k),
			);
			parcel.rotation.z = Math.sign(from) * k * Math.PI * 2;
		}
	}
	function clearFloor() {
		crate.visible = false;
		for (const { parcel } of parcels) {
			parcel.visible = false;
		}
	}
	return { root, panel, pack, clearFloor };
}
