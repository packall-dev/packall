import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { add, glow, matte, toy } from "../src/materials.mjs";
import { random } from "../src/math.mjs";

const box = (w, h, d, r = 0.04) => new RoundedBoxGeometry(w, h, d, 3, r);
const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const position = new THREE.Vector3();
const scale = new THREE.Vector3();
const euler = new THREE.Euler();

function scatter(parent, geometry, material, count, place) {
	const mesh = new THREE.InstancedMesh(geometry, material, count);
	const tint = new THREE.Color();
	for (let i = 0; i < count; i++) {
		const { at, size = 1, turn = [0, 0, 0], color } = place(i);
		quaternion.setFromEuler(euler.set(...turn));
		position.set(...at);
		scale.set(...(Array.isArray(size) ? size : [size, size, size]));
		mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
		if (color !== undefined) {
			mesh.setColorAt(i, tint.set(color));
		}
	}
	mesh.castShadow = true;
	mesh.receiveShadow = true;
	mesh.frustumCulled = false;
	parent.add(mesh);
	return mesh;
}

function archShape(width, height) {
	const shape = new THREE.Shape();
	const half = width / 2;
	shape.moveTo(-half, 0);
	shape.lineTo(half, 0);
	shape.lineTo(half, height - half);
	shape.absarc(0, height - half, half, 0, Math.PI, false);
	shape.lineTo(-half, 0);
	return shape;
}

const arched = (width, height, depth) =>
	new THREE.ExtrudeGeometry(archShape(width, height), {
		depth,
		bevelEnabled: false,
		curveSegments: 24,
	});

const PETALS = ["#ffffff", "#ffd3dd", "#ff9db4", "#ffe9b8", "#f6c1ff"];

function flowers(parent, count, seed, place) {
	const spot = (i) => ({
		at: place(i, (offset) => random(seed + i * 3.1 + offset)),
		size: 0.6 + random(seed + i) * 0.8,
	});
	scatter(parent, new THREE.IcosahedronGeometry(0.11, 1), toy("#ffffff"), count, (i) => ({
		...spot(i),
		color: PETALS[i % PETALS.length],
	}));
	scatter(parent, new THREE.IcosahedronGeometry(0.12, 0), matte("#6fa96b"), count, (i) => {
		const { at, size } = spot(i + 0.5);
		return { at: [at[0], at[1], at[2] - 0.08], size };
	});
}

export const DOOR_Z = 20;

/** The altar stands at z = 0 and the doors at `DOOR_Z`. */
export function createChapel() {
	const root = new THREE.Group();
	const wall = matte("#e8c7a5");
	const wood = toy("#a86a43", { roughness: 0.55 });
	const dark = toy("#7d4a30", { roughness: 0.55 });
	add(root, new THREE.BoxGeometry(16, 0.2, 28), matte("#d9a878"), [0, -0.1, 8]);
	scatter(root, new THREE.BoxGeometry(15.8, 0.012, 0.03), matte("#b98554"), 34, (i) => ({
		at: [0, 0.004, -5 + i * 0.8],
	}));
	add(root, box(2.5, 0.02, 21), matte("#fff6ec"), [0, 0.012, 10.5]);
	add(root, box(6.4, 0.3, 4.2, 0.08), wood, [0, -0.16, -0.4]);

	add(root, new THREE.BoxGeometry(16, 10, 0.3), matte("#5f86a3"), [0, 5, -4.4]);
	for (const side of [-1, 1]) {
		add(root, new THREE.BoxGeometry(0.3, 10, 28), wall, [side * 7.6, 5, 8]);
		for (let i = 0; i < 5; i++) {
			const z = 0.5 + i * 4.3;
			const pane = new THREE.Mesh(
				new THREE.ShapeGeometry(archShape(1.7, 4.6), 24),
				glow(["#ffc877", "#ffa7a0", "#9fdcff", "#ffd98a", "#c9b0ff"][i], 0.95),
			);
			pane.position.set(side * 7.42, 2, z);
			pane.rotation.y = -side * (Math.PI / 2);
			root.add(pane);
			for (const [w, h, y] of [
				[0.07, 4.6, 4.2],
				[1.75, 0.07, 3.4],
				[1.75, 0.07, 4.9],
			]) {
				add(root, box(0.07, h, w, 0.02), wood, [side * 7.38, y, z]);
			}
			const beam = new THREE.Mesh(
				new THREE.PlaneGeometry(1.5, 9.5),
				new THREE.MeshBasicMaterial({
					color: "#ffdca8",
					transparent: true,
					opacity: 0.055,
					blending: THREE.AdditiveBlending,
					depthWrite: false,
					side: THREE.DoubleSide,
				}),
			);
			beam.position.set(side * 4.4, 3.1, z);
			beam.rotation.set(0, -side * (Math.PI / 2), 0);
			beam.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), side * -0.95);
			root.add(beam);
		}
	}
	for (let i = 0; i < 6; i++) {
		for (const side of [-1, 1]) {
			add(
				root,
				box(0.22, 6.6, 0.28),
				dark,
				[side * 3.5, 9.1, i * 4.3 - 1.6],
				[0, 0, side * 0.95],
			);
		}
	}

	const rose = new THREE.Mesh(new THREE.CircleGeometry(1.7, 48), glow("#ffcb78", 1));
	rose.position.set(0, 6.1, -4.22);
	root.add(rose);
	add(root, new THREE.TorusGeometry(1.72, 0.12, 14, 56), wood, [0, 6.1, -4.18]);
	for (let i = 0; i < 4; i++) {
		add(root, box(3.4, 0.07, 0.06, 0.02), wood, [0, 6.1, -4.18], [0, 0, (i * Math.PI) / 4]);
	}

	const arch = [-2.6, 2.6];
	for (const x of arch) {
		add(root, new THREE.CylinderGeometry(0.09, 0.09, 3.2, 16), matte("#ffffff"), [
			x,
			1.6,
			-1.7,
		]);
	}
	add(
		root,
		new THREE.TorusGeometry(2.6, 0.09, 12, 48, Math.PI),
		matte("#ffffff"),
		[0, 3.2, -1.7],
	);
	flowers(root, 260, 3, (i, pick) => {
		const k = i / 260;
		const jitter = () => (pick(1) - 0.5) * 0.5;
		if (k < 0.2 || k > 0.8) {
			const x = k < 0.2 ? -2.6 : 2.6;
			const h = k < 0.2 ? k / 0.2 : (1 - k) / 0.2;
			return [x + jitter(), h * 3.2, -1.7 + (pick(2) - 0.4) * 0.45];
		}
		const angle = Math.PI * (1 - (k - 0.2) / 0.6);
		const radius = 2.6 + jitter();
		return [
			Math.cos(angle) * radius,
			3.2 + Math.sin(angle) * radius,
			-1.7 + (pick(2) - 0.4) * 0.45,
		];
	});

	for (let row = 0; row < 5; row++) {
		for (const side of [-1, 1]) {
			const z = 5 + row * 2.5;
			add(root, box(4, 0.14, 0.8), wood, [side * 3.7, 0.62, z]);
			add(root, box(4, 1.05, 0.12), wood, [side * 3.7, 0.95, z + 0.46]);
			for (const x of [1.72, 5.68]) {
				add(root, box(0.14, 1.35, 0.95), dark, [side * x, 0.68, z + 0.05]);
			}
			flowers(root, 14, 60 + row * 7 + side, (_, pick) => [
				side * 1.64 + (pick(1) - 0.5) * 0.24,
				1.25 + (pick(2) - 0.5) * 0.35,
				z + 0.05 + (pick(3) - 0.5) * 0.35,
			]);
		}
	}

	add(root, new THREE.BoxGeometry(5.9, 10, 0.4), wall, [-5, 5, DOOR_Z + 0.2]);
	add(root, new THREE.BoxGeometry(5.9, 10, 0.4), wall, [5, 5, DOOR_Z + 0.2]);
	add(root, new THREE.BoxGeometry(4.2, 5, 0.4), wall, [0, 7.4, DOOR_Z + 0.2]);
	const outside = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), glow("#ffcf86", 1.05));
	outside.position.set(0, 3, DOOR_Z + 3.5);
	outside.rotation.y = Math.PI;
	root.add(outside);
	const doors = [-1, 1].map((side) => {
		const hinge = new THREE.Group();
		hinge.position.set(side * 2.05, 0, DOOR_Z);
		add(hinge, box(2.03, 4.95, 0.16), wood, [-side * 1.02, 2.47, 0]);
		for (const y of [1.3, 3.5]) {
			add(hinge, box(1.5, 1.8, 0.2), dark, [-side * 1.02, y, 0]);
		}
		add(hinge, new THREE.SphereGeometry(0.09, 16, 12), toy("#ffcf5c"), [
			-side * 1.85,
			2.3,
			-0.14,
		]);
		root.add(hinge);
		return { hinge, side };
	});
	const dustCount = 160;
	const dust = new THREE.InstancedMesh(
		new THREE.IcosahedronGeometry(0.02, 0),
		new THREE.MeshBasicMaterial({ color: "#fff0cc", transparent: true, opacity: 0.6 }),
		dustCount,
	);
	dust.frustumCulled = false;
	root.add(dust);

	function pose(t, open) {
		root.visible = true;
		outside.visible = open > 0;
		for (const { hinge, side } of doors) {
			hinge.rotation.y = -side * open * 1.75;
		}
		for (let i = 0; i < dustCount; i++) {
			position.set(
				(random(i) - 0.5) * 12 + Math.sin(t * 0.4 + i) * 0.3,
				(random(i + 200) * 6 + t * 0.09) % 6,
				random(i + 400) * 20 - 2,
			);
			matrix.makeTranslation(position.x, position.y, position.z);
			dust.setMatrixAt(i, matrix);
		}
		dust.instanceMatrix.needsUpdate = true;
	}
	return { root, pose };
}

/** Where tree `i` stands, and its size. */
function tree(i) {
	const side = i % 2 ? 1 : -1;
	const size = 0.8 + random(i + 7) * 0.8;
	return { x: side * (7.5 + random(i) * 20), z: 8 + i * 3.1, size };
}

/** The chapel front stands at z = 0, and the road runs away from it towards +z. */
export function createCountryside() {
	const root = new THREE.Group();
	const grass = matte("#6fa648");
	add(root, new THREE.PlaneGeometry(600, 700), grass, [0, -0.02, 120], [-Math.PI / 2, 0, 0]);
	add(root, new THREE.PlaneGeometry(7, 420), matte("#6d6878"), [0, 0, 195], [-Math.PI / 2, 0, 0]);
	for (const side of [-1, 1]) {
		add(
			root,
			new THREE.PlaneGeometry(0.16, 420),
			matte("#fff6e3"),
			[side * 3.2, 0.006, 195],
			[-Math.PI / 2, 0, 0],
		);
	}
	scatter(root, new THREE.BoxGeometry(0.2, 0.01, 1.7), matte("#ffe08a"), 90, (i) => ({
		at: [0, 0.006, i * 4 - 4],
	}));
	scatter(root, new THREE.SphereGeometry(1, 40, 20), matte("#ffffff"), 34, (i) => {
		const side = i % 2 ? 1 : -1;
		const width = 32 + random(i) * 40;
		return {
			at: [side * (width + 26 + random(i + 50) * 40), -4, -80 + i * 13],
			size: [width, 11 + random(i + 9) * 19, width],
			color: ["#6da548", "#5c9640", "#7cb254", "#4f8a3d"][i % 4],
		};
	});
	const trees = 90;
	scatter(root, new THREE.CylinderGeometry(0.16, 0.24, 1.7, 10), matte("#8a5b3d"), trees, (i) => {
		const { x, z, size } = tree(i);
		return { at: [x, 0.85 * size, z], size };
	});
	for (const [y, radius, shift] of [
		[2.5, 1.25, 0],
		[3.4, 0.95, 0.25],
	]) {
		scatter(root, new THREE.IcosahedronGeometry(radius, 2), matte("#ffffff"), trees, (i) => {
			const { x, z, size } = tree(i);
			return {
				at: [x + shift * size, y * size, z],
				size,
				color: ["#5fa35a", "#77b562", "#f0a86a", "#e98b8b"][
					i % 7 < 4 ? i % 2 : (i % 2) + 2
				],
			};
		});
	}
	scatter(root, box(0.12, 0.9, 0.12, 0.02), matte("#ffffff"), 240, (i) => ({
		at: [(i % 2 ? 1 : -1) * 4.6, 0.45, 12 + Math.floor(i / 2) * 2.1],
	}));
	scatter(root, box(0.06, 0.1, 2.1, 0.02), matte("#ffffff"), 480, (i) => ({
		at: [(i % 2 ? 1 : -1) * 4.6, i % 4 < 2 ? 0.42 : 0.72, 13 + Math.floor(i / 4) * 2.1],
	}));
	scatter(root, new THREE.IcosahedronGeometry(0.09, 1), toy("#ffffff"), 700, (i) => {
		const side = i % 2 ? 1 : -1;
		return {
			at: [side * (3.9 + random(i) ** 2 * 9), 0.08, random(i + 900) * 250],
			color: PETALS[i % PETALS.length],
		};
	});

	const clouds = new THREE.Group();
	scatter(
		clouds,
		new THREE.IcosahedronGeometry(1, 3),
		new THREE.MeshStandardMaterial({
			color: "#ffffff",
			roughness: 1,
			emissive: "#ffb79a",
			emissiveIntensity: 0.18,
		}),
		150,
		(i) => {
			const cloud = Math.floor(i / 6);
			const angle = (cloud / 25) * Math.PI * 2;
			const part = i % 6;
			return {
				at: [
					Math.sin(angle) * 230 + (part - 2.5) * 8,
					52 + random(cloud) * 45 + random(i) * 4,
					110 + Math.cos(angle) * 270,
				],
				size: [9 + random(i + 3) * 6, 5 + random(i + 5) * 5, 8],
			};
		},
	).castShadow = false;
	root.add(clouds);

	const dome = new THREE.Mesh(
		new THREE.SphereGeometry(480, 32, 24),
		new THREE.ShaderMaterial({
			side: THREE.BackSide,
			depthWrite: false,
			uniforms: { sun: { value: new THREE.Vector3(0.03, 0.075, 1).normalize() } },
			vertexShader:
				"varying vec3 at; void main() { at = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
			fragmentShader: `
				varying vec3 at;
				uniform vec3 sun;
				void main() {
					vec3 ray = normalize(at);
					float h = clamp(ray.y * 1.5, 0.0, 1.0);
					vec3 color = mix(vec3(1.0, 0.42, 0.13), vec3(0.86, 0.27, 0.22), smoothstep(0.0, 0.2, h));
					color = mix(color, vec3(0.07, 0.16, 0.5), smoothstep(0.12, 0.85, h));
					float near = max(dot(ray, sun), 0.0);
					color += vec3(1.0, 0.7, 0.35) * (pow(near, 14.0) * 0.45 + smoothstep(0.9968, 0.9974, near) * 1.6);
					gl_FragColor = vec4(color, 1.0);
				}`,
		}),
	);
	dome.position.z = 110;
	root.add(dome);

	const wall = matte("#fff3e4");
	const roof = toy("#d4695a", { roughness: 0.7 });
	const chapel = new THREE.Group();
	chapel.position.z = -7;
	root.add(chapel);
	const front = new THREE.Shape();
	front.moveTo(-5, 0);
	front.lineTo(5, 0);
	front.lineTo(5, 5.4);
	front.lineTo(0, 9.6);
	front.lineTo(-5, 5.4);
	const doorway = new THREE.Path();
	doorway.moveTo(-1.7, 0);
	doorway.lineTo(-1.7, 3);
	doorway.absarc(0, 3, 1.7, Math.PI, 0, true);
	doorway.lineTo(1.7, 0);
	front.holes.push(doorway);
	add(
		chapel,
		new THREE.ExtrudeGeometry(front, { depth: 13, bevelEnabled: false }),
		wall,
		[0, 0, -13],
	);
	const glowing = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 4.8), glow("#ffcf82", 1.2));
	glowing.position.set(0, 2.4, -3);
	chapel.add(glowing);
	for (const side of [-1, 1]) {
		add(
			chapel,
			box(7.1, 0.36, 14.4, 0.1),
			roof,
			[side * 2.75, 7.45, -6.4],
			[0, 0, side * -0.7],
		);
		add(chapel, arched(1.2, 2.6, 0.1), glow("#ffc877", 1.1), [side * 3.35, 1.6, 0.02]);
	}
	add(chapel, box(2.6, 4, 2.6, 0.08), wall, [0, 9.6, -2]);
	add(chapel, new THREE.ConeGeometry(2.2, 4.4, 4), roof, [0, 13.7, -2], [0, Math.PI / 4, 0]);
	add(chapel, new THREE.SphereGeometry(0.62, 28, 18), toy("#ffcf5c"), [0, 9.9, -0.6]);
	add(chapel, box(5.4, 0.24, 2.4, 0.06), matte("#e4d3c2"), [0, 0.06, 1]);
	flowers(root, 150, 21, (i, pick) => {
		const angle = Math.PI * (1 - i / 150);
		const radius = 2.02 + (pick(1) - 0.5) * 0.42;
		const y = 3 + Math.sin(angle) * radius;
		return [Math.cos(angle) * radius, y, -6.86 + pick(2) * 0.3];
	});

	const confetti = scatter(
		root,
		new THREE.PlaneGeometry(0.13, 0.08),
		new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 }),
		360,
		(i) => ({ at: [0, -5, 0], color: [...PETALS, "#4fd589", "#ffd54a", "#5b95d6"][i % 8] }),
	);

	/** Confetti falls around `z` for as long as `amount` is above 0. */
	function pose(t, { z = 0, amount = 0 }) {
		root.visible = true;
		confetti.visible = amount > 0;
		for (let i = 0; i < 360; i++) {
			const fall = (random(i) * 7 + t * (1.1 + random(i + 60))) % 7;
			position.set(
				(random(i + 120) - 0.5) * 13 + Math.sin(t * 2 + i) * 0.35,
				7 - fall,
				z + (random(i + 240) - 0.5) * 17,
			);
			quaternion.setFromEuler(euler.set(t * 4 + i, t * 3 + i * 2, i));
			scale.setScalar(i / 360 < amount ? 1 : 0);
			confetti.setMatrixAt(i, matrix.compose(position, quaternion, scale));
		}
		confetti.instanceMatrix.needsUpdate = true;
	}
	return { root, pose };
}
