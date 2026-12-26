import * as THREE from "three";

import { box, createCharacter } from "../src/characters.mjs";
import { add, chrome, glow, matte, toy } from "../src/materials.mjs";
import { random } from "../src/math.mjs";
import { bend, createTube } from "../src/tube.mjs";

export const SWING = { top: 4.2, rope: 3.1, x: -1.1 };
export const GLASS_Z = 1.1;
export const BEAT = 0.5;

function createPlayground() {
	const root = new THREE.Group();
	add(
		root,
		new THREE.CylinderGeometry(26, 26, 0.2, 48),
		matte("#6f7f86"),
		[0, -0.1, 0],
	).castShadow = false;
	const steel = toy("#56707c", { roughness: 0.5 });
	add(
		root,
		new THREE.CylinderGeometry(0.09, 0.09, 6.2, 16),
		steel,
		[0, SWING.top, 0],
		[0, 0, Math.PI / 2],
	);
	for (const x of [-3, 3]) {
		for (const side of [-1, 1]) {
			add(
				root,
				new THREE.CylinderGeometry(0.08, 0.08, 4.5, 16),
				steel,
				[x, SWING.top / 2, side * 0.75],
				[side * -0.35, 0, 0],
			);
		}
	}
	const rope = matte("#cfc6b4");
	const swings = [SWING.x, -SWING.x].map((x) => {
		const swing = new THREE.Group();
		swing.position.set(x, SWING.top, 0);
		for (const side of [-1, 1]) {
			add(swing, new THREE.CylinderGeometry(0.025, 0.025, SWING.rope, 8), rope, [
				side * 0.66,
				-SWING.rope / 2,
				0,
			]);
		}
		add(swing, box(1.5, 0.1, 0.62, 0.04), toy("#a86a43"), [0, -SWING.rope, 0]);
		root.add(swing);
		return swing;
	});
	const bark = matte("#51474a");
	for (let i = 0; i < 9; i++) {
		const x = (i - 4) * 3.4 + random(i) * 1.5;
		const z = -8 - random(i + 5) * 5;
		add(root, new THREE.CylinderGeometry(0.12, 0.26, 5, 8), bark, [x, 2.5, z]);
		for (const side of [-1, 1]) {
			const branch = createTube(bark);
			root.add(branch);
			const y = 3.1 + random(i + side) * 1.2;
			bend(
				branch,
				new THREE.Vector3(x, y, z),
				new THREE.Vector3(x + side * 0.7, y + 0.5, z),
				new THREE.Vector3(x + side * 1.2, y + 1.6, z),
				0.06,
			);
		}
	}
	const leaf = add(root, box(0.2, 0.02, 0.13, 0.01), toy("#d98a4a"));
	return { root, swings, leaf };
}

function tiles(color, line, across, down) {
	const canvas = document.createElement("canvas");
	canvas.width = 128;
	canvas.height = 128;
	const context = canvas.getContext("2d");
	context.fillStyle = line;
	context.fillRect(0, 0, 128, 128);
	context.fillStyle = color;
	context.fillRect(4, 4, 120, 120);
	const map = new THREE.CanvasTexture(canvas);
	map.colorSpace = THREE.SRGBColorSpace;
	map.wrapS = THREE.RepeatWrapping;
	map.wrapT = THREE.RepeatWrapping;
	map.anisotropy = 8;
	map.repeat.set(across, down);
	return new THREE.MeshStandardMaterial({ map, roughness: 0.5 });
}

function createPool() {
	const root = new THREE.Group();
	const depth = 2.2;
	add(root, new THREE.BoxGeometry(10, 0.2, 7), tiles("#8cc7d6", "#dff1f4", 20, 14), [0, -0.1, 0]);
	const wall = tiles("#7dbccd", "#dff1f4", 20, 4.4);
	add(root, new THREE.BoxGeometry(10, depth, 0.2), wall, [0, depth / 2, -3.6]);
	const end = tiles("#7dbccd", "#dff1f4", 14, 4.4);
	for (const side of [-1, 1]) {
		add(root, new THREE.BoxGeometry(0.2, depth, 7), end, [side * 5.1, depth / 2, 0]);
		add(root, box(5, 0.2, 13, 0.06), matte("#d9cfc0"), [side * 7.6, depth + 0.05, -1]);
	}
	add(root, box(20.2, 0.2, 5, 0.06), matte("#d9cfc0"), [0, depth + 0.05, -6]);
	for (const x of [3.5, 4.2]) {
		add(root, new THREE.CylinderGeometry(0.05, 0.05, 2.5, 14), chrome, [x, 1.7, -3.3]);
		add(
			root,
			new THREE.TorusGeometry(0.25, 0.05, 12, 24, Math.PI),
			chrome,
			[x, 2.95, -3.55],
			[0, Math.PI / 2, 0],
		);
	}
	for (let i = 0; i < 4; i++) {
		add(root, box(0.7, 0.05, 0.14, 0.02), chrome, [3.85, 0.55 + i * 0.48, -3.3]);
	}
	add(root, new THREE.CylinderGeometry(0.3, 0.3, 0.03, 24), matte("#4d6d78"), [-2.9, 0.01, 1.3]);
	const ring = new THREE.Group();
	add(
		ring,
		new THREE.TorusGeometry(0.78, 0.25, 20, 48),
		toy("#ffd54a"),
		[0, 0, 0],
		[Math.PI / 2, 0, 0],
	);
	for (let i = 0; i < 6; i++) {
		const angle = (i / 6) * Math.PI * 2;
		add(
			ring,
			new THREE.TorusGeometry(0.255, 0.05, 10, 24),
			toy("#ffffff"),
			[Math.cos(angle) * 0.78, 0, Math.sin(angle) * 0.78],
			[0, -angle, 0],
		);
	}
	ring.position.set(0, 0.42, 0);
	root.add(ring);
	return { root, ring };
}

function createWindow() {
	const root = new THREE.Group();
	const brick = tiles("#4f6076", "#3b485b", 9, 5);
	for (const [w, h, x, y] of [
		[6, 9, -4.7, 1],
		[6, 9, 4.7, 1],
		[3.4, 4, 0, 4.5],
		[3.4, 4, 0, -2.1],
	]) {
		add(root, new THREE.BoxGeometry(w, h, 0.3), brick, [x, y, GLASS_Z]);
	}
	const frame = toy("#e8e2d6", { roughness: 0.6 });
	for (const side of [-1, 1]) {
		add(root, box(0.18, 2.5, 0.42, 0.04), frame, [side * 1.66, 1.2, GLASS_Z]);
		add(root, box(3.5, 0.18, 0.42, 0.04), frame, [0, 1.2 + side * 1.2, GLASS_Z]);
	}
	add(root, box(3.9, 0.16, 0.8, 0.05), frame, [0, -0.06, GLASS_Z + 0.2]);
	add(root, new THREE.BoxGeometry(9, 7, 0.2), matte("#d69a63"), [0, 1.6, -2.6]);
	add(
		root,
		new THREE.CylinderGeometry(0.4, 0.62, 0.62, 28),
		glow("#ffcf86", 1.15),
		[1.35, 2, -1.9],
	);
	add(root, new THREE.CylinderGeometry(0.04, 0.04, 2, 10), chrome, [1.35, 0.8, -1.9]);
	const pane = add(
		root,
		new THREE.PlaneGeometry(3.2, 2.3),
		new THREE.MeshStandardMaterial({
			color: "#a9c9ec",
			transparent: true,
			opacity: 0.07,
			roughness: 0.1,
		}),
		[0, 1.2, GLASS_Z],
	);
	pane.castShadow = false;
	const drops = new THREE.InstancedMesh(
		new THREE.SphereGeometry(0.03, 10, 8),
		new THREE.MeshPhysicalMaterial({
			color: "#dcecff",
			transparent: true,
			opacity: 0.6,
			roughness: 0.05,
			clearcoat: 1,
		}),
		130,
	);
	drops.frustumCulled = false;
	root.add(drops);
	const matrix = new THREE.Matrix4();
	function rain(t) {
		for (let i = 0; i < 130; i++) {
			const runs = i % 3 === 0;
			const fall = runs ? (t * (0.35 + random(i) * 0.6) + random(i + 9)) % 1 : random(i + 9);
			const size = 0.4 + random(i + 40) * 0.9;
			matrix.makeScale(size * 0.8, size * (runs ? 2.6 : 1), 0.4);
			matrix.setPosition(
				(random(i + 80) - 0.5) * 3.1 + (runs ? Math.sin(fall * 11 + i) * 0.03 : 0),
				2.3 - fall * 2.2,
				GLASS_Z + 0.02,
			);
			drops.setMatrixAt(i, matrix);
		}
		drops.instanceMatrix.needsUpdate = true;
	}
	return { root, rain };
}

const FLOOR = ["#d9403f", "#3f7fc4", "#ffd54a", "#4fd589", "#c98bdb"];

function createDanceFloor() {
	const root = new THREE.Group();
	const lights = [];
	for (let column = 0; column < 11; column++) {
		for (let row = 0; row < 7; row++) {
			const material = glow("#ffffff");
			const tile = add(root, box(1.14, 0.12, 1.14, 0.05), material, [
				(column - 5) * 1.2,
				-0.07,
				(row - 4) * 1.2,
			]);
			tile.castShadow = false;
			lights.push({
				material,
				color: FLOOR[(column * 2 + row * 3) % 5],
				seed: column * 7 + row,
			});
		}
	}
	add(root, new THREE.BoxGeometry(24, 0.1, 20), matte("#15182b"), [0, -0.2, 0]);
	const curtain = toy("#4a3a86", { roughness: 0.7 });
	for (let i = 0; i < 34; i++) {
		add(root, new THREE.CylinderGeometry(0.36, 0.4, 9, 16), curtain, [
			(i - 16.5) * 0.58,
			4,
			-6,
		]);
	}
	const ball = new THREE.Mesh(
		new THREE.IcosahedronGeometry(0.62, 3),
		new THREE.MeshStandardMaterial({
			color: "#ffffff",
			metalness: 1,
			roughness: 0.12,
			flatShading: true,
		}),
	);
	ball.position.set(0, 4.35, -2);
	root.add(ball);
	add(root, new THREE.CylinderGeometry(0.02, 0.02, 4, 8), chrome, [0, 6.6, -2]);
	const beams = Array.from({ length: 6 }, (_, index) => {
		const beam = new THREE.Mesh(
			new THREE.ConeGeometry(1.1, 9, 32, 1, true),
			new THREE.MeshBasicMaterial({
				color: FLOOR[index % 5],
				transparent: true,
				opacity: 0.13,
				blending: THREE.AdditiveBlending,
				depthWrite: false,
				side: THREE.DoubleSide,
			}),
		);
		beam.geometry.translate(0, -4.5, 0);
		beam.position.set((index - 2.5) * 2, 7.4, -3.4);
		root.add(beam);
		return beam;
	});
	function pulse(t) {
		const beat = Math.floor(t / BEAT);
		const glowing = 1 - ((t / BEAT) % 1) * 0.55;
		for (const { material, color, seed } of lights) {
			const lit = random(seed + beat * 13) > 0.5;
			material.color.set(color).multiplyScalar(lit ? glowing * 0.85 : 0.13);
		}
		ball.rotation.y = t;
		for (const [index, beam] of beams.entries()) {
			beam.rotation.z = Math.sin(t * Math.PI + index) * 0.35;
		}
	}
	return { root, pulse };
}

/** A see-through box with a dashed outline: the plugin does not exist. */
export function createImaginedPlugin() {
	return createCharacter({
		color: "#e9edf5",
		seed: 5.2,
		tag: "your plugin",
		tagColor: "#1b2430",
		limb: "#c3cad8",
		build(body) {
			const ghost = toy("#f4f6fb", { transparent: true, opacity: 0.5 });
			add(body, box(1, 1.06, 0.9, 0.07), ghost, [0, 0.53, 0]);
			const outline = new THREE.LineSegments(
				new THREE.EdgesGeometry(new THREE.BoxGeometry(1.02, 1.08, 0.92)),
				new THREE.LineBasicMaterial({ visible: false }),
			);
			const { position } = outline.geometry.attributes;
			const from = new THREE.Vector3();
			const to = new THREE.Vector3();
			const ink = matte("#1b2430");
			for (let i = 0; i < position.count; i += 2) {
				from.fromBufferAttribute(position, i);
				to.fromBufferAttribute(position, i + 1);
				for (let dash = 0; dash < 6; dash++) {
					const middle = from.clone().lerp(to, (dash + 0.5) / 6);
					const size = to.clone().sub(from).divideScalar(9);
					add(
						body,
						new THREE.BoxGeometry(
							Math.abs(size.x) + 0.028,
							Math.abs(size.y) + 0.028,
							Math.abs(size.z) + 0.028,
						),
						ink,
						[middle.x, middle.y + 0.53, middle.z],
					);
				}
			}
		},
	});
}

export function createPlaces() {
	return {
		playground: createPlayground(),
		pool: createPool(),
		window: createWindow(),
		floor: createDanceFloor(),
	};
}
