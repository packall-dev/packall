import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { add, chrome, label, matte, toy } from "./materials.mjs";
import { clamp, lerp, wander } from "./math.mjs";
import { bend, createTube } from "./tube.mjs";

const HIP = 0.36;
const white = toy("#ffffff", { roughness: 0.25 });
const ink = toy("#14161c", { roughness: 0.12, clearcoat: 1 });
const shoe = toy("#23262f");

/**
 * Builds one character. Its front faces +z, its feet stand on y = 0, and `pose` sets everything
 * that moves.
 */
export function createCharacter(options) {
	const { color, build, seed, halfWidth = 0.5, faceZ = 0.46, faceY = 0.62, limb, tag } = options;
	const root = new THREE.Group();
	const body = new THREE.Group();
	root.add(body);
	body.position.y = HIP;
	build(body);

	const face = new THREE.Group();
	face.position.set(0, faceY, faceZ);
	body.add(face);
	const skin = toy(color);
	const eyes = [-0.19, 0.19].map((x) => {
		const eye = new THREE.Group();
		eye.position.x = x;
		face.add(eye);
		const ball = add(eye, new THREE.SphereGeometry(0.155, 32, 24), white);
		ball.scale.z = 0.45;
		const pupil = add(eye, new THREE.SphereGeometry(0.085, 24, 18), ink);
		pupil.scale.z = 0.35;
		const glint = add(eye, new THREE.SphereGeometry(0.024, 12, 10), white);
		const brow = add(face, new THREE.CapsuleGeometry(0.026, 0.15, 6, 12), ink);
		return { eye, pupil, glint, brow, x };
	});
	const mouth = createMouth();
	mouth.mesh.position.set(0, -0.28, 0.012);
	face.add(mouth.mesh);

	if (tag !== undefined) {
		const plate = label(tag, {
			width: 0.62,
			height: 0.2,
			color: options.tagColor ?? "#ffffff",
			font: "JetBrains Mono",
			weight: 800,
			scale: 0.86,
		});
		plate.position.set(0, options.tagY ?? 0.15, options.tagZ ?? faceZ + 0.012);
		body.add(plate);
	}

	const limbMaterial = limb === undefined ? skin : toy(limb);
	const arms = [-1, 1].map((side) => {
		const tube = createTube(limbMaterial);
		body.add(tube);
		return { side, tube, hand: add(body, new THREE.SphereGeometry(0.115, 20, 16), white) };
	});
	const legs = [-1, 1].map((side) => {
		const tube = createTube(limbMaterial);
		root.add(tube);
		const foot = add(root, new THREE.SphereGeometry(0.15, 20, 14), shoe);
		foot.scale.set(0.85, 0.55, 1.25);
		return { side, tube, foot };
	});

	const sweat = add(face, new THREE.SphereGeometry(0.055, 16, 12), toy("#8fd8ff"));
	const from = new THREE.Vector3();
	const to = new THREE.Vector3();
	const control = new THREE.Vector3();

	function pose(t, state) {
		const { p = [0, 0, 0], turn = 0, pitch = 0, roll = 0, squash = 0, lean = 0 } = state;
		root.visible = true;
		root.position.set(...p);
		root.rotation.set(pitch, turn, roll, "YXZ");
		root.scale.setScalar(state.scale ?? 1);
		const breath = Math.sin(t * 2.4 + seed * 5) * 0.012;
		const stride = state.walk ?? null;
		const bob = stride === null ? 0 : Math.abs(Math.sin(stride)) * 0.12;
		body.position.y = HIP + bob;
		body.rotation.set(lean, 0, stride === null ? 0 : Math.sin(stride) * 0.09);
		const tall = 1 + breath - squash;
		body.scale.set(1 / Math.sqrt(tall), tall, 1 / Math.sqrt(tall));

		const blink = (t * 0.37 + seed * 0.61) % 1 < 0.035 ? 0.08 : 1;
		const open = Math.min(state.lids ?? 1, 1.25) * blink;
		const [lookX, lookY] = state.look ?? [wander(t * 0.6, seed) * 0.25, 0];
		for (const { eye, pupil, glint, brow, x } of eyes) {
			eye.scale.set(1, Math.max(open, 0.08), 1);
			pupil.position.set(lookX * 0.062, lookY * 0.062, 0.062);
			pupil.scale.setScalar(state.pupils ?? 1).setZ(0.35);
			glint.position.set(lookX * 0.062 + 0.032, lookY * 0.062 + 0.036, 0.092);
			const worry = state.worry ?? 0;
			brow.position.set(x, 0.235 + (state.brows ?? 0) * 0.09, 0.05);
			brow.rotation.z = Math.PI / 2 + Math.sign(x) * -worry * 0.55;
		}
		mouth.draw(state.mouth ?? {});
		sweat.visible = state.sweat !== undefined;
		if (sweat.visible) {
			sweat.position.set(0.4, 0.34 - state.sweat * 0.5, 0.02);
			sweat.scale.set(1, 1.5, 0.7).multiplyScalar(clamp(1.3 - state.sweat, 0.2, 1));
		}

		for (const { side, tube, hand } of arms) {
			const swing = stride === null ? 0 : Math.sin(stride) * side * 0.32;
			const rest = [side * (halfWidth + 0.17), 0.2, 0.1 + swing];
			const target = (side < 0 ? state.right : state.left) ?? rest;
			from.set(side * (halfWidth - 0.04), 0.42, 0.02);
			to.set(...target);
			control.set(
				side * (halfWidth + 0.32),
				lerp(from.y, to.y, 0.5) - 0.1,
				(from.z + to.z) / 2 + 0.06,
			);
			bend(tube, from, control, to, 0.052);
			hand.position.copy(to);
		}
		for (const { side, tube, foot } of legs) {
			tube.visible = state.seated !== true;
			foot.visible = tube.visible;
			const phase = stride === null ? 0 : stride + (side > 0 ? Math.PI : 0);
			const lift = stride === null ? (state.tuck ?? 0) : Math.max(0, Math.cos(phase)) * 0.24;
			from.set(side * 0.2, body.position.y + 0.06, 0);
			to.set(
				side * 0.21,
				0.08 + lift,
				stride === null ? 0.06 : 0.05 + Math.sin(phase) * 0.36,
			);
			control.set(side * 0.24, (from.y + to.y) / 2, to.z * 0.5 + 0.12);
			bend(tube, from, control, to, 0.06);
			foot.position.set(to.x, to.y, to.z + 0.05);
		}
	}

	return { root, body, face, pose, arms };
}

/** Repaints only when an expression changes. */
function createMouth() {
	const canvas = document.createElement("canvas");
	canvas.width = 384;
	canvas.height = 256;
	const context = canvas.getContext("2d");
	const map = new THREE.CanvasTexture(canvas);
	map.colorSpace = THREE.SRGBColorSpace;
	const mesh = new THREE.Mesh(
		new THREE.PlaneGeometry(0.6, 0.4),
		new THREE.MeshStandardMaterial({
			map,
			transparent: true,
			depthWrite: false,
			roughness: 0.6,
		}),
	);
	let last = "";

	function draw({ smile = 0.4, open = 0, width = 0.5, teeth = false }) {
		const key = [smile, open, width].map((value) => value.toFixed(2)).join() + teeth;
		if (key === last) {
			return;
		}
		last = key;
		context.clearRect(0, 0, 384, 256);
		const half = 40 + width * 110;
		const corner = 118 - smile * 34;
		const middle = 118 + smile * 26;
		const lower = middle + 8 + Math.max(open, teeth ? 0.42 : 0) * 105;
		context.lineWidth = 13;
		context.lineCap = "round";
		context.lineJoin = "round";
		context.strokeStyle = "#1a1418";
		const lips = new Path2D();
		lips.moveTo(192 - half, corner);
		lips.quadraticCurveTo(192, middle * 2 - corner, 192 + half, corner);
		if (open > 0.04 || teeth) {
			lips.bezierCurveTo(
				192 + half * 0.9,
				lower * 1.12,
				192 - half * 0.9,
				lower * 1.12,
				192 - half,
				corner,
			);
			lips.closePath();
			context.fillStyle = "#4a1020";
			// oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas, not an array
			context.fill(lips);
			context.save();
			context.clip(lips);
			context.fillStyle = "#ffffff";
			if (teeth) {
				context.fillRect(0, 0, 384, 256);
				context.lineWidth = 4;
				context.strokeStyle = "#c9ced6";
				context.beginPath();
				context.moveTo(192 - half, corner + 10);
				context.quadraticCurveTo(192, middle * 2 - corner + 60, 192 + half, corner + 10);
				for (let x = -3; x <= 3; x++) {
					context.moveTo(192 + (x * half) / 3.6, 0);
					context.lineTo(192 + (x * half) / 3.6, 256);
				}
				context.stroke();
			} else {
				context.fillRect(0, 0, 384, middle + 10);
				context.fillStyle = "#f0697c";
				context.beginPath();
				context.ellipse(192, lower + 12, half * 0.6, 34, 0, 0, Math.PI * 2);
				context.fill();
			}
			context.restore();
			context.lineWidth = 11;
			context.strokeStyle = "#1a1418";
		}
		context.stroke(lips);
		map.needsUpdate = true;
	}
	return { mesh, draw };
}

/** Lips for dialogue. The cut has no recorded speech to follow. */
export const talk = (t, amount = 1) =>
	clamp(0.15 + Math.abs(Math.sin(t * 13)) * 0.55 + Math.sin(t * 7.3) * 0.2) * amount;

export const box = (w, h, d, r = 0.1) => new RoundedBoxGeometry(w, h, d, 6, r);

export function bowTie(color) {
	const tie = new THREE.Group();
	const cloth = toy(color, { roughness: 0.7 });
	for (const side of [-1, 1]) {
		const wing = add(tie, new THREE.ConeGeometry(0.1, 0.17, 4), cloth, [side * 0.09, 0, 0]);
		wing.rotation.set(Math.PI / 4, 0, side * (Math.PI / 2));
		wing.scale.z = 0.55;
	}
	add(tie, new THREE.SphereGeometry(0.045, 14, 12), cloth, [0, 0, 0.03]);
	return tie;
}

export function createPackall() {
	return createCharacter({
		color: "#4fd589",
		seed: 1,
		tag: "packall",
		tagColor: "#0f1218",
		limb: "#3bb673",
		build(body) {
			add(body, box(1, 1.06, 0.9, 0.07), toy("#4fd589"), [0, 0.53, 0]);
			const seam = matte("#0f1218");
			for (const x of [-0.488, 0.488]) {
				for (const z of [-0.438, 0.438]) {
					add(body, new THREE.CylinderGeometry(0.017, 0.017, 0.98, 10), seam, [
						x,
						0.53,
						z,
					]);
				}
				for (const y of [0.013, 1.047]) {
					add(
						body,
						new THREE.CylinderGeometry(0.017, 0.017, 0.84, 10),
						seam,
						[x, y, 0],
						[Math.PI / 2, 0, 0],
					);
				}
			}
			for (const z of [-0.438, 0.438]) {
				for (const y of [0.013, 1.047]) {
					add(
						body,
						new THREE.CylinderGeometry(0.017, 0.017, 0.94, 10),
						seam,
						[0, y, z],
						[0, 0, Math.PI / 2],
					);
				}
			}
			const tie = bowTie("#0f1218");
			tie.position.set(0, -0.01, 0.5);
			body.add(tie);
		},
	});
}

/** `dress` adds what npm wears to its body. */
export function createNpm(dress = () => {}) {
	return createCharacter({
		color: "#d9403f",
		seed: 2.4,
		tag: "npm",
		tagY: 0.16,
		tagZ: 0.48,
		limb: "#b32f2f",
		build(body) {
			add(body, box(1, 1.08, 0.9, 0.12), toy("#d9403f"), [0, 0.54, 0]);
			dress(body);
		},
	});
}

export function createPypi() {
	return createCharacter({
		color: "#3f7fc4",
		seed: 3,
		tag: "PyPI",
		tagColor: "#24405f",
		tagY: 0.19,
		tagZ: 0.53,
		faceZ: 0.5,
		limb: "#336aa6",
		build(body) {
			add(body, new THREE.CapsuleGeometry(0.5, 0.2, 14, 40), toy("#3f7fc4"), [0, 0.6, 0]);
			add(
				body,
				new THREE.CylinderGeometry(0.512, 0.47, 0.27, 40),
				toy("#ffd54a"),
				[0, 0.19, 0],
			);
			const hat = toy("#ffd54a");
			add(
				body,
				new THREE.CylinderGeometry(0.2, 0.22, 0.2, 28),
				hat,
				[0.1, 1.2, 0],
				[0, 0, -0.2],
			);
			add(
				body,
				new THREE.CylinderGeometry(0.33, 0.33, 0.035, 32),
				hat,
				[0.08, 1.1, 0],
				[0, 0, -0.2],
			);
		},
	});
}

/** A bystander is nobody in particular: a household shape with no name, logo or project colour. */
export function createGuest(index) {
	const kinds = [
		{
			color: "#c98bdb",
			faceZ: 0.43,
			build(body, skin) {
				add(body, new THREE.CylinderGeometry(0.42, 0.62, 0.32, 8), skin, [0, 0.95, 0]);
				add(body, new THREE.CylinderGeometry(0.62, 0.1, 0.8, 8), skin, [0, 0.4, 0]);
			},
		},
		{
			color: "#f4efe6",
			faceZ: 0.475,
			build(body, skin) {
				add(body, new THREE.CylinderGeometry(0.47, 0.42, 1, 40), skin, [0, 0.52, 0]);
				add(body, new THREE.TorusGeometry(0.23, 0.065, 14, 28), skin, [0.52, 0.55, 0]);
				add(
					body,
					new THREE.CylinderGeometry(0.42, 0.42, 0.03, 32),
					toy("#6b3f2a"),
					[0, 1.01, 0],
				);
			},
		},
		{
			color: "#e59a55",
			faceZ: 0.47,
			build(body, skin) {
				add(body, box(0.98, 0.98, 0.86, 0.04), skin, [0, 0.52, 0]);
				const slat = matte("#a9652f");
				for (const y of [0.1, 0.94]) {
					add(body, box(1.04, 0.13, 0.92, 0.03), slat, [0, y, 0]);
				}
			},
		},
		{
			color: "#9aa7b8",
			faceZ: 0.5,
			build(body, skin) {
				const nut = add(
					body,
					new THREE.CylinderGeometry(0.56, 0.56, 0.86, 6),
					skin,
					[0, 0.52, 0],
				);
				nut.rotation.y = Math.PI / 6;
				add(
					body,
					new THREE.TorusGeometry(0.29, 0.07, 12, 30),
					chrome,
					[0, 0.96, 0],
					[Math.PI / 2, 0, 0],
				);
			},
		},
		{
			color: "#58c4c4",
			faceZ: 0.535,
			build(body, skin) {
				add(body, new THREE.SphereGeometry(0.53, 40, 28), skin, [0, 0.52, 0]);
				add(body, new THREE.CylinderGeometry(0.17, 0.2, 0.34, 28), skin, [0, 1.08, 0]);
				add(
					body,
					new THREE.CylinderGeometry(0.14, 0.12, 0.13, 20),
					matte("#b98552"),
					[0, 1.29, 0],
				);
			},
		},
	];
	const kind = kinds[index % kinds.length];
	const color = new THREE.Color(kind.color).offsetHSL((index % 3) * 0.03, 0, (index % 2) * -0.03);
	const skin = toy(color, { flatShading: index % kinds.length === 0 });
	return createCharacter({
		color,
		seed: 10 + index,
		faceZ: kind.faceZ,
		faceY: 0.6,
		build: (body) => kind.build(body, skin),
	});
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
			const { position } = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.02, 1.08, 0.92))
				.attributes;
			const from = new THREE.Vector3();
			const to = new THREE.Vector3();
			const dashes = matte("#1b2430");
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
						dashes,
						[middle.x, middle.y + 0.53, middle.z],
					);
				}
			}
		},
	});
}
