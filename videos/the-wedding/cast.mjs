import * as THREE from "three";

import {
	box,
	createCharacter,
	createGuest,
	createNpm,
	createPackall,
	createPypi,
} from "../src/characters.mjs";
import { add, chrome, label, matte, toy } from "../src/materials.mjs";
import { lerp } from "../src/math.mjs";

function createVeil(body) {
	const geometry = new THREE.PlaneGeometry(1, 1, 14, 16);
	const cloth = new THREE.Mesh(
		geometry,
		new THREE.MeshStandardMaterial({
			color: "#ffffff",
			transparent: true,
			opacity: 0.8,
			roughness: 1,
			side: THREE.DoubleSide,
			depthWrite: false,
		}),
	);
	cloth.frustumCulled = false;
	body.add(cloth);
	const petal = toy("#ffe3ea");
	const heart = toy("#ffc94d");
	for (let i = 0; i < 9; i++) {
		const x = (i - 4) * 0.105;
		const y = 1.13 - Math.abs(i - 4) * 0.012;
		add(body, new THREE.SphereGeometry(0.075, 14, 12), petal, [x, y, 0.12]).scale.y = 0.75;
		add(body, new THREE.SphereGeometry(0.028, 10, 8), heart, [x, y + 0.05, 0.15]);
	}
	const { position } = geometry.attributes;
	/** `wind` runs from 0, hanging straight down, to 1, streaming out behind. */
	return function blow(t, wind) {
		for (let row = 0; row <= 16; row++) {
			const v = row / 16;
			for (let column = 0; column <= 14; column++) {
				const u = column / 14 - 0.5;
				const angle = lerp(0.18, 1.45, wind);
				const ripple =
					Math.sin(v * 7 - t * lerp(1.6, 17, wind) + u * 4) * v * lerp(0.03, 0.13, wind);
				const length = 1.25;
				position.setXYZ(
					row * 15 + column,
					u * lerp(1.02, 1.3, v),
					1.12 -
						Math.cos(angle) * v * length +
						ripple * Math.sin(angle) -
						Math.abs(u) * 0.08,
					0.05 -
						Math.min(v * 6, 1) * 0.5 * (1 - wind * 0.3) -
						Math.sin(angle) * v * length -
						ripple * Math.cos(angle) +
						Math.cos(u * 26) * 0.02,
				);
			}
		}
		position.needsUpdate = true;
		geometry.computeVertexNormals();
	};
}

/** npm wears the veil, and carries the keys and the shades it needs later. */
function createBride() {
	let blowVeil;
	const npm = createNpm((body) => {
		blowVeil = createVeil(body);
	});
	const shades = new THREE.Group();
	for (const x of [-0.19, 0.19]) {
		add(
			shades,
			box(0.33, 0.24, 0.05, 0.024),
			toy("#14161c", { roughness: 0.12, clearcoat: 1 }),
			[x, 0, 0],
		);
	}
	add(
		shades,
		box(0.16, 0.04, 0.04, 0.015),
		toy("#14161c", { roughness: 0.12, clearcoat: 1 }),
		[0, 0.07, 0],
	);
	shades.position.set(0, 0.01, 0.12);
	npm.face.add(shades);

	const keys = new THREE.Group();
	add(keys, new THREE.TorusGeometry(0.09, 0.014, 10, 28), chrome);
	const brass = new THREE.MeshStandardMaterial({
		color: "#ffce54",
		metalness: 0.9,
		roughness: 0.25,
	});
	keys.blades = [-0.35, 0.05, 0.42].map((angle, index) => {
		const key = new THREE.Group();
		key.position.y = -0.09;
		if (index === 1) {
			add(key, box(0.13, 0.2, 0.035, 0.015), toy("#ffffff"), [0, -0.14, 0]);
			const mark = label("♥", { width: 0.11, height: 0.11, color: "#d9403f", scale: 0.9 });
			mark.position.set(0, -0.14, 0.02);
			key.add(mark);
		} else {
			add(key, new THREE.TorusGeometry(0.045, 0.017, 10, 20), brass, [0, -0.05, 0]);
			add(key, box(0.03, 0.18, 0.02, 0.006), brass, [0, -0.18, 0]);
			add(key, box(0.05, 0.022, 0.02, 0.006), brass, [0.03, -0.21, 0]);
			add(key, box(0.05, 0.022, 0.02, 0.006), brass, [0.03, -0.25, 0]);
		}
		key.userData.angle = angle;
		keys.add(key);
		return key;
	});
	npm.body.add(keys);
	return { ...npm, blowVeil, shades, keys };
}

function createOfficiant() {
	return createCharacter({
		color: "#e3b583",
		seed: 4,
		halfWidth: 0.44,
		faceY: 0.86,
		faceZ: 0.36,
		limb: "#2b2d3a",
		build(body) {
			add(body, box(0.88, 1.3, 0.7, 0.16), toy("#e3b583"), [0, 0.72, 0]);
			add(body, box(0.93, 0.6, 0.75, 0.14), toy("#2b2d3a", { roughness: 0.8 }), [0, 0.22, 0]);
			add(body, box(0.2, 0.1, 0.05, 0.02), toy("#ffffff"), [0, 0.46, 0.37]);
			for (const x of [-0.19, 0.19]) {
				add(body, new THREE.TorusGeometry(0.18, 0.016, 10, 32), chrome, [x, 0.86, 0.46]);
			}
			const book = new THREE.Group();
			add(book, box(0.62, 0.05, 0.42, 0.02), toy("#7a2f3a"));
			add(book, box(0.56, 0.05, 0.37, 0.02), matte("#fffaf0"), [0, 0.035, 0]);
			book.position.set(0, 0.36, 0.62);
			book.rotation.x = 0.5;
			body.add(book);
		},
	});
}

export function createCast() {
	return {
		packall: createPackall(),
		npm: createBride(),
		pypi: createPypi(),
		officiant: createOfficiant(),
		guests: Array.from({ length: 12 }, (_, index) => createGuest(index)),
	};
}
