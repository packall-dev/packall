import { arc, lerp, smooth, wander } from "../src/math.mjs";
import { APART, SCREEN } from "./set.mjs";

function look(camera, from, at, fov) {
	camera.position.set(...from);
	camera.lookAt(...at);
	camera.fov = fov;
	camera.updateProjectionMatrix();
}

/** Fills the frame with one machine's screen, square on so its text stays legible. */
function readScreen(camera, x, t, from) {
	const settle = smooth(t, from, from + 0.45);
	const push = lerp(4.6, 3.55, settle);
	look(
		camera,
		[x + lerp(0.7, 0, settle), SCREEN.y + wander(t * 0.3, 2) * 0.006, SCREEN.z + push],
		[x, SCREEN.y - 0.02, SCREEN.z],
		28,
	);
}

const PACKALL_HOME = [-2.75, 0, 0.9];
const waiting = { p: [7.2, 0, 0.9], turn: -0.35 };

const gloom = {
	...waiting,
	worry: 0.8,
	brows: 0.2,
	look: [-0.5, 0.1],
	mouth: { smile: -0.6, width: 0.25 },
};

const joy = (t) => ({
	...waiting,
	p: [7.2, Math.abs(Math.sin(t * 7)) * 0.35, 0.9],
	brows: 0.9,
	look: [-0.4, 0.1],
	mouth: { smile: 1, open: 0.55, width: 0.45 },
	left: [0.7, 1.1, 0.2],
	right: [-0.7, 1.1, 0.2],
});

export const shots = [
	{
		id: "two-machines",
		to: 3.7,
		draw({ camera, cast, world, t }) {
			const pan = smooth(t, 1.45, 2.2);
			look(
				camera,
				[lerp(-4.2, 4.2, pan), lerp(3, 2.9, pan), 11.2],
				[lerp(-4.4, 4.5, pan), 1.75, -0.6],
				34 + arc(t, 1.45, 2.2) * 5,
			);
			cast.packall.pose(t, {
				p: PACKALL_HOME,
				turn: 0.1,
				look: [lerp(-0.5, 0.9, pan), 0.1],
				right: [-0.7, 0.95 + Math.sin(t * 10) * 0.08, 0.2],
				mouth: { smile: 0.9, width: 0.4 },
			});
			cast.neighbor.pose(t, gloom);
			world.drive.visible = false;
		},
	},
	{
		id: "empty-caches",
		to: 7.7,
		draw({ camera, t }) {
			readScreen(camera, APART, t, 3.7);
		},
	},
	{
		id: "pack",
		to: 14.7,
		draw({ camera, t }) {
			readScreen(camera, -APART, t, 7.7);
		},
	},
	{
		id: "carry",
		to: 18.5,
		draw({ camera, cast, world, t }) {
			const stops = [
				[14.7, -4.3],
				[15.7, -2.1],
				[16.55, 2.15],
				[17.4, 4.2],
			];
			const leg = stops.findLastIndex(([at]) => t >= at);
			const [from, x] = stops[leg];
			const [until, next] = stops[leg + 1] ?? [from + 1, x];
			const at = lerp(x, next, Math.min((t - from) / (until - from), 1));
			const flight = arc(t, 15.7, 16.55);
			const arrived = smooth(t, 17.4, 17.7);
			look(
				camera,
				[at * 0.72 + 0.2, lerp(2.4, 2.9, flight), lerp(8.4, 9.6, flight)],
				[at * 0.86, 1.35 + flight * 0.7, 0],
				36,
			);
			const p = [at, flight * 1.7, lerp(1.1, 0.75, arrived)];
			cast.packall.pose(t, {
				p,
				turn: lerp(1.05, 0.25, arrived),
				walk: flight > 0 || arrived > 0 ? null : t * 16,
				tuck: flight * 0.5,
				squash: arc(t, 16.55, 16.85) * 0.18,
				brows: 0.7,
				look: [0.7, 0.1],
				mouth: { smile: 0.9, open: 0.2 + flight * 0.5, width: 0.42 },
				left: [0.42, 1.24, 0.12],
				right: [-0.42, 1.24, 0.12],
			});
			world.drive.visible = true;
			world.drive.position.set(p[0], p[1] + 1.93, p[2] + 0.12);
			world.drive.rotation.set(0, lerp(0.35, 0.1, arrived), Math.sin(t * 16) * 0.05);
			cast.neighbor.pose(t, t < 16.5 ? { ...gloom, look: [-0.9, 0.2], brows: 0.8 } : joy(t));
		},
	},
	{
		id: "install",
		to: 24.1,
		draw({ camera, t }) {
			readScreen(camera, APART, t, 18.5);
		},
	},
	{
		id: "run",
		to: 27.2,
		draw({ camera, cast, t }) {
			const back = smooth(t, 26, 26.7);
			look(
				camera,
				[APART - back * 0.3, SCREEN.y + back * 0.5, SCREEN.z + lerp(3.55, 9.4, back)],
				[APART, SCREEN.y - lerp(0.02, 0.7, back), SCREEN.z],
				lerp(28, 32, back),
			);
			cast.packall.pose(t, {
				...joy(t + 0.2),
				p: [2.85, Math.abs(Math.sin(t * 7 + 1.4)) * 0.35, 0.9],
				turn: 0.35,
				look: [0.5, 0.1],
			});
			cast.neighbor.pose(t, joy(t));
		},
	},
	{ id: "end-card", to: 30, place: "card" },
];
