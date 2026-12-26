import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { add, chrome, glow, label, matte, toy } from "../src/materials.mjs";
import { random } from "../src/math.mjs";
import { bend, createTube } from "../src/tube.mjs";

const box = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 6, r);

/** The convertible faces +z. The driver sits at +x. */
export function createCar() {
	const root = new THREE.Group();
	const shell = new THREE.Group();
	root.add(shell);
	const paint = toy("#f0cd92", { roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 });
	const trim = toy("#2b9c93", { roughness: 0.25, clearcoat: 1 });
	const leather = toy("#b5533f", { roughness: 0.6 });

	add(shell, box(2.5, 0.62, 5, 0.28), paint, [0, 0.72, 0]);
	add(shell, box(2.54, 0.16, 4.7, 0.07), trim, [0, 0.62, 0]);
	add(shell, box(2.3, 0.42, 1.5, 0.2), paint, [0, 1.08, 1.62]);
	add(shell, box(2.3, 0.4, 0.86, 0.19), paint, [0, 1.07, -2]);
	for (const side of [-1, 1]) {
		add(shell, box(0.2, 0.42, 2.6, 0.09), paint, [side * 1.13, 1.08, -0.35]);
		for (const z of [1.55, -1.55]) {
			add(shell, box(0.5, 0.5, 1.35, 0.24), paint, [side * 1.13, 0.86, z]);
		}
	}
	for (const z of [0.12, -1.42]) {
		add(shell, box(2, 0.2, 0.75, 0.09), leather, [0, 0.98, z]);
		add(shell, box(2, 0.62, 0.2, 0.09), leather, [0, 1.2, z - 0.42]);
	}
	const glass = new THREE.MeshPhysicalMaterial({
		color: "#cdeef5",
		transparent: true,
		opacity: 0.22,
		roughness: 0.05,
	});
	const screen = new THREE.Group();
	screen.position.set(0, 1.22, 0.98);
	screen.rotation.x = -0.32;
	shell.add(screen);
	add(screen, box(2, 0.32, 0.03, 0.01), glass, [0, 0.16, 0]).castShadow = false;
	add(screen, box(2.12, 0.06, 0.07, 0.03), chrome, [0, 0.34, 0]);
	for (const side of [-1, 1]) {
		add(screen, box(0.06, 0.36, 0.07, 0.03), chrome, [side * 1.03, 0.18, 0]);
	}
	const wheelRim = new THREE.Group();
	wheelRim.position.set(0.55, 1.42, 0.74);
	wheelRim.rotation.x = -0.95;
	shell.add(wheelRim);
	const rubber = matte("#22252d");
	add(wheelRim, new THREE.TorusGeometry(0.24, 0.035, 12, 36), rubber);
	add(wheelRim, box(0.5, 0.05, 0.03, 0.01), rubber);

	for (const [z, direction] of [
		[2.52, 1],
		[-2.52, -1],
	]) {
		add(shell, box(2.5, 0.16, 0.2, 0.08), chrome, [0, 0.5, z]);
		const plate = label("npm i", {
			width: 0.86,
			height: 0.27,
			color: "#1b2430",
			back: "#d5d2c8",
			font: "JetBrains Mono",
			weight: 800,
		});
		plate.position.set(
			0,
			direction > 0 ? 0.76 : 0.6,
			z + direction * (direction > 0 ? 0.03 : 0.12),
		);
		plate.rotation.y = direction > 0 ? 0 : Math.PI;
		shell.add(plate);
		for (const side of [-1, 1]) {
			const at = [side * 0.88, 0.86, z - direction * 0.05];
			add(shell, new THREE.SphereGeometry(0.2, 24, 18), chrome, at).scale.z = 0.5;
			add(
				shell,
				new THREE.SphereGeometry(0.15, 24, 18),
				direction > 0 ? glow("#fff0c4", 1) : glow("#ff4a3d", 1),
				[at[0], at[1], at[2] + direction * 0.06],
			).scale.z = 0.5;
		}
	}
	const sign = new THREE.Group();
	sign.position.set(0, 1.34, -2.5);
	sign.rotation.y = Math.PI;
	sign.rotation.z = 0.035;
	add(sign, box(2.02, 0.52, 0.05, 0.02), matte("#ffffff"));
	const lettering = label("JUST PACKED", {
		width: 1.94,
		height: 0.44,
		color: "#d9403f",
		weight: 700,
	});
	lettering.position.z = 0.03;
	sign.add(lettering);
	shell.add(sign);

	const wheels = [];
	for (const x of [-1.16, 1.16]) {
		for (const z of [-1.55, 1.55]) {
			const wheel = new THREE.Group();
			wheel.position.set(x, 0.42, z);
			const side = [0, 0, Math.PI / 2];
			add(wheel, new THREE.CylinderGeometry(0.42, 0.42, 0.3, 36), rubber, [0, 0, 0], side);
			add(
				wheel,
				new THREE.CylinderGeometry(0.29, 0.29, 0.32, 36),
				matte("#ffffff"),
				[0, 0, 0],
				side,
			);
			add(wheel, new THREE.CylinderGeometry(0.2, 0.2, 0.34, 6), chrome, [0, 0, 0], side);
			root.add(wheel);
			wheels.push(wheel);
		}
	}

	const cord = matte("#fff4dd");
	const tins = Array.from({ length: 9 }, (_, index) => {
		const tin = new THREE.Group();
		const isBox = index % 3 !== 2;
		const isWheel = index % 2 === 1;
		const text = isWheel ? ".whl" : ".tgz";
		if (isBox) {
			const color = isWheel ? "#5b95d6" : "#d79a5b";
			add(tin, box(0.44, 0.38, 0.44, 0.04), toy(color));
			add(tin, box(0.1, 0.39, 0.45, 0.01), matte("#fff1cf"));
			for (const turn of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
				const mark = label(text, {
					width: 0.36,
					height: 0.17,
					color: "#1b2430",
					back: "#ffffff",
				});
				mark.position.set(Math.sin(turn) * 0.228, 0.02, Math.cos(turn) * 0.228);
				mark.rotation.y = turn;
				tin.add(mark);
			}
		} else {
			add(tin, new THREE.CylinderGeometry(0.19, 0.19, 0.42, 28), chrome);
			add(
				tin,
				new THREE.CylinderGeometry(0.197, 0.197, 0.26, 28),
				toy(isWheel ? "#ffd54a" : "#d9403f"),
			);
		}
		root.add(tin);
		const string = createTube(cord);
		root.add(string);
		return { tin, string, index };
	});

	const puffs = Array.from({ length: 12 }, () => {
		const puff = add(
			root,
			new THREE.IcosahedronGeometry(0.3, 3),
			new THREE.MeshStandardMaterial({ color: "#ffffff", transparent: true, roughness: 1 }),
		);
		puff.castShadow = false;
		return puff;
	});

	const from = new THREE.Vector3();
	const control = new THREE.Vector3();

	/** `travel` is the distance driven, and `speed` runs from 0, parked, to 1. */
	function pose(t, { z = 0, travel = 0, speed = 0, bounce = 0 }) {
		root.visible = true;
		root.position.set(Math.sin(t * 1.7) * 0.12 * speed, 0, z);
		root.rotation.y = Math.cos(t * 1.7) * 0.025 * speed;
		shell.position.y = Math.sin(t * 23) * 0.018 * speed - bounce * 0.12;
		shell.rotation.x = -0.045 * speed + Math.sin(t * 9) * 0.012 * speed;
		shell.rotation.z = Math.sin(t * 1.7) * 0.02 * speed + bounce * 0.03;
		wheelRim.rotation.z = Math.sin(t * 5) * 0.25 * speed;
		for (const wheel of wheels) {
			wheel.rotation.x = travel / 0.42;
		}
		for (const { tin, string, index } of tins) {
			const reach = 1.1 + index * 0.33;
			const hop = Math.abs(Math.sin(t * (7 + random(index) * 4) + index * 2)) * speed;
			const sway = Math.sin(t * (3 + random(index + 9) * 3) + index) * (0.25 + speed * 0.3);
			const x = (random(index + 30) - 0.5) * (speed > 0 ? 2.2 : 1.8) + sway * speed;
			tin.position.set(x, 0.2 + hop * (0.35 + random(index + 4) * 0.55), -2.7 - reach);
			tin.rotation.set(t * 6 * speed + index, index * 1.3, hop * 1.5);
			if (speed === 0) {
				tin.rotation.set(0, index * 1.3, 0);
			}
			from.set(((index % 5) - 2) * 0.4, 0.45, -2.62);
			control.set((from.x + x) / 2, 0.12 + hop * 0.3, -2.7 - reach * 0.5);
			bend(string, from, control, tin.position, 0.014);
		}
		puffs.forEach((puff, index) => {
			const age = (t * 1.9 + index / puffs.length) % 1;
			puff.visible = speed > 0;
			puff.position.set(
				(index % 2 ? 0.9 : -0.9) + Math.sin(index * 5) * 0.3 * age,
				0.25 + age * 0.8,
				-2.6 - age * 4.2 * speed,
			);
			puff.scale.setScalar(0.3 + age * 1.5);
			puff.material.opacity = (1 - age) * 0.5 * Math.min(speed * 2, 1);
		});
	}
	return { root, shell, pose };
}
