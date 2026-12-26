import { arc, clamp, lerp, pop, smooth, wander } from "../src/math.mjs";
import { BEAT, SWING } from "./set.mjs";

function look(camera, from, at, fov, roll = 0) {
	camera.position.set(...from);
	camera.up.set(Math.sin(roll), Math.cos(roll), 0);
	camera.lookAt(...at);
	camera.fov = fov;
	camera.updateProjectionMatrix();
}

const lonely = {
	worry: 0.85,
	brows: 0.1,
	lids: 0.82,
	mouth: { smile: -0.55, width: 0.26 },
};

/** When the notification lands, and when the dancing starts. Both sit on the music's beat. */
export const NOTIFIED = 7.5;
export const DROP = 9.5;

export const shots = [
	{
		id: "swing",
		to: 3.2,
		place: "playground",
		draw({ camera, cast, places, t, k }) {
			look(camera, [lerp(1.5, 0.7, k), 2.2, lerp(10.6, 9.5, k)], [0, 2, 0], 36);
			const angle = Math.sin(t * 2) * 0.17;
			const { swings, leaf } = places.playground;
			swings[0].rotation.x = angle;
			swings[1].rotation.x = Math.sin(t * 2.3 + 2) * 0.03;
			const seat = SWING.rope - 0.05;
			cast.npm.pose(t, {
				...lonely,
				p: [
					SWING.x,
					SWING.top - Math.cos(angle) * seat - Math.cos(angle) * 0.36,
					-Math.sin(angle) * (seat + 0.36),
				],
				pitch: angle,
				look: [lerp(-0.1, 0.85, smooth(t, 1.4, 1.8)), -0.3],
				left: [0.66, 0.7, 0.02],
				right: [-0.66, 0.7, 0.02],
			});
			leaf.position.set(3.4 - t * 1.5, 0.35 + Math.sin(t * 3) * 0.2, 2.6);
			leaf.rotation.set(t * 5, t * 3, 0);
		},
	},
	{
		id: "pool",
		to: 5.4,
		place: "pool",
		draw({ camera, cast, places, t, k }) {
			look(
				camera,
				[lerp(-0.8, 0.4, k), lerp(6.3, 6.9, k), lerp(8.2, 9, k)],
				[0, 0.75, -0.3],
				37,
			);
			places.pool.ring.rotation.y = 0.3;
			cast.npm.pose(t, {
				...lonely,
				p: [0, 0.06, 0],
				turn: 0.12,
				look: [Math.sin(t * 2) * 0.5, lerp(-0.2, 0.4, k)],
				right: [-0.98, 0.42 + Math.max(0, Math.sin(t * 7)) * 0.16, 0.35],
				left: [0.98, 0.42 + Math.max(0, Math.sin(t * 7 + 1)) * 0.16, 0.35],
			});
		},
	},
	{
		id: "window",
		to: DROP,
		place: "window",
		draw({ camera, cast, places, t, k }) {
			look(camera, [wander(t * 0.4, 2) * 0.03, 1.35, lerp(6.6, 5.7, k)], [0, 0.85, 0], 33);
			places.window.rain(t);
			const heard = smooth(t, NOTIFIED + 0.15, NOTIFIED + 0.35);
			const hope = smooth(t, 8.6, 8.95);
			cast.npm.pose(t, {
				p: [-0.25, -0.05, 0.25],
				turn: 0.12,
				roll: lerp(0.09, 0, heard),
				worry: lerp(0.9, 0, heard),
				brows: heard * 1.1,
				lids: lerp(0.7, 1.22, heard),
				pupils: 1 + hope * 0.25,
				look: [lerp(0.4, 0.05, heard), lerp(-0.5, 0.85, heard) - hope * 0.8],
				mouth: {
					smile: lerp(-0.6, 1, hope),
					open: hope * 0.35,
					width: lerp(0.24, 0.5, hope),
				},
				left: [0.66, 0.78 - smooth(t, 5.6, 7.3) * 0.22, 0.68],
			});
		},
	},
	{
		id: "together",
		to: 13.5,
		place: "floor",
		draw({ camera, cast, places, t }) {
			const since = t - DROP;
			const beat = Math.floor(since / BEAT + 1e-6);
			const phase = (since / BEAT + 1e-6) % 1;
			const hit = pop(phase, 0, 0.55);
			const side = beat % 2 ? 1 : -1;
			const sway = lerp(-side, side, clamp(hit, 0, 1.15)) * 0.19;
			look(
				camera,
				[Math.sin(since * 0.5) * 0.7, 1.75, lerp(7.7, 6.5, smooth(since, 0, 3.6))],
				[0, 0.98, 0],
				34,
			);
			places.floor.pulse(since);
			const bounce = arc(phase, 0, 0.6) * 0.1;
			const shared = {
				roll: sway,
				squash: 0.09 * (1 - hit),
				lean: arc(phase, 0, 0.5) * 0.13,
				lids: 0.95,
				brows: 0.35,
				look: [side * 0.45, 0],
				mouth: { smile: 1, width: 0.5, teeth: true },
				left: [0.68, side > 0 ? 0.95 : 0.35, 0.35],
				right: [-0.68, side > 0 ? 0.35 : 0.95, 0.35],
			};
			for (const [name, x] of [
				["npm", -1.75],
				["pypi", 0],
				["plugin", 1.75],
			]) {
				cast[name].pose(t, { ...shared, p: [x, bounce, 0] });
			}
		},
	},
	{ id: "end-card", to: 16.5, place: "card" },
];
