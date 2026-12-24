import { arc, lerp, smooth, wander } from "../src/math.mjs";
import { SCREEN } from "./set.mjs";

function look(camera, from, at, fov) {
	camera.position.set(...from);
	camera.lookAt(...at);
	camera.fov = fov;
	camera.updateProjectionMatrix();
}

const WIDE = { from: [0, 2.7, 12.4], at: [0, 1.95, 0], fov: 32 };
const CLOSE = { from: [0, SCREEN.y, SCREEN.z + 7.05], at: [0, SCREEN.y - 0.04, SCREEN.z], fov: 28 };

/** Moves from the whole studio, at 0, to the screen alone, at 1. Close up, its text is square on. */
function frame(camera, k, t) {
	const drift = wander(t * 0.3, 2) * (1 - k) * 0.12;
	look(
		camera,
		WIDE.from.map((value, axis) => lerp(value, CLOSE.from[axis], k) + (axis === 0 ? drift : 0)),
		WIDE.at.map((value, axis) => lerp(value, CLOSE.at[axis], k)),
		lerp(WIDE.fov, CLOSE.fov, k),
	);
}

const hop = (t, offset) => Math.abs(Math.sin(t * 6 + offset)) * 0.26;
const happy = { brows: 0.6, mouth: { smile: 1, open: 0.35, width: 0.46 } };

const reading = (id, to) => ({
	id,
	to,
	draw({ camera, t }) {
		frame(camera, 1, t);
	},
});

export const shots = [
	{
		id: "project",
		to: 7.4,
		draw({ camera, cast, t }) {
			frame(camera, smooth(t, 2.3, 3.1), t);
			cast.npm.pose(t, {
				...happy,
				p: [-3.9, 0, 1.3],
				turn: 0.3,
				right: [-0.72, 1.05 + Math.sin(t * 10) * 0.08, 0.2],
			});
			cast.packall.pose(t, {
				p: [-2.5, 0, 1.6],
				turn: 0.3,
				look: [0.7, 0.6],
				mouth: { smile: 0.8, width: 0.4 },
				left: [0.75, 0.98, 0.1],
			});
			cast.pypi.pose(t, {
				...happy,
				p: [3.7, 0, 1.3],
				turn: -0.3,
				left: [0.72, 1.05 + Math.sin(t * 10 + 1) * 0.08, 0.2],
			});
		},
	},
	reading("pack", 18),
	{
		id: "crate",
		to: 22,
		draw({ camera, cast, world, t, k }) {
			look(camera, [lerp(-0.5, 0.5, k), 2.2, lerp(8.6, 7.9, k)], [0, 0.85, 0.6], 34);
			world.pack(t);
			const cheer = smooth(t, 20.2, 20.4);
			const throwing = (at) => arc(t, at - 0.25, at + 0.35);
			const tgz = throwing(18.5);
			const whl = Math.max(throwing(19), throwing(19.5));
			cast.npm.pose(t, {
				...happy,
				p: [-2.6, cheer * hop(t, 0), 1.3],
				turn: 0.5,
				look: [0.7, 0],
				left: [0.6, lerp(0.75, 1.2, Math.max(tgz, cheer)), 0.5],
				right: [-0.68, lerp(0.4, 1.15, cheer), 0.3],
			});
			cast.pypi.pose(t, {
				...happy,
				p: [2.6, cheer * hop(t, 1), 1.3],
				turn: -0.5,
				look: [-0.7, 0],
				right: [-0.6, lerp(0.75, 1.2, Math.max(whl, cheer)), 0.5],
				left: [0.68, lerp(0.4, 1.15, cheer), 0.3],
			});
			cast.packall.pose(t, {
				...happy,
				p: [0, 0.35 + cheer * hop(t, 2), 0.5],
				look: [Math.sin(t * 5) * 0.4 * (1 - cheer), -0.5 * (1 - cheer)],
				left: [0.72, lerp(0.7, 1.2, cheer), 0.35],
				right: [-0.72, lerp(0.7, 1.2, cheer), 0.35],
			});
		},
	},
	reading("manifest", 29.4),
	reading("host", 38.4),
	reading("route", 43.4),
	{
		id: "join",
		to: 47.4,
		draw({ camera, cast, t, k }) {
			look(camera, [lerp(0.6, 0, k), 1.9, lerp(9.2, 8.5, k)], [0, 1.15, 0.6], 34);
			const landed = smooth(t, 44.5, 44.6);
			const x = lerp(5.4, 2.7, smooth(t, 43.7, 44.5));
			for (const [name, at, offset] of [
				["npm", -2.7, 0],
				["packall", -0.9, 1],
				["pypi", 0.9, 2],
			]) {
				cast[name].pose(t, {
					...happy,
					p: [at, landed * hop(t, offset), 1.3],
					look: [lerp(0.9, 0.1, smooth(t, 45, 45.3)), 0],
					left: [0.7, lerp(0.5, 1.1, landed), 0.3],
					right: [-0.7, lerp(0.3, 1.1, landed), 0.3],
				});
			}
			cast.plugin.pose(t, {
				...happy,
				p: [x, arc(t, 43.7, 44.5) * 0.9 + landed * hop(t, 3), 1.3],
				look: [-0.4, 0],
				tuck: arc(t, 43.7, 44.5) * 0.4,
				left: [0.7, 1.1, 0.3],
				right: [-0.7, 1.1, 0.3],
			});
		},
	},
	{ id: "end-card", to: 52, place: "card" },
];
