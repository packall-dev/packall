import { talk } from "../src/characters.mjs";
import { arc, clamp, lerp, mix, pop, random, smooth, wander } from "../src/math.mjs";

const NPM_AT = [-0.95, 0, 1.2];
const PACKALL_AT = [0.95, 0, 1.2];
const joined = { left: [0.62, 0.32, 0.42], right: [-0.62, 0.32, 0.42] };

function look(camera, from, at, fov, roll = 0) {
	camera.position.set(...from);
	camera.up.set(Math.sin(roll), Math.cos(roll), 0);
	camera.lookAt(...at);
	camera.fov = fov;
	camera.updateProjectionMatrix();
}

/** Handheld movement, so a held shot does not freeze. */
const drift = (t, amount) => [wander(t * 0.5, 3) * amount, wander(t * 0.45, 8) * amount, 0];
const plus = (a, b) => a.map((value, index) => value + b[index]);

const seat = (index) => {
	const row = Math.floor(index / 4);
	const place = index % 4;
	return [(place < 2 ? -1 : 1) * (2.55 + (place % 2) * 1.55), 0.32, 5.05 + row * 2.5];
};

/** `rise` gives each guest's own progress from seated, 0, to on their feet, 1. */
function congregation(cast, t, rise = () => 0, extra = {}) {
	cast.guests.forEach((guest, index) => {
		const k = rise(index);
		const [x, y, z] = seat(index);
		const jump = arc(k, 0, 0.75) * 0.75;
		guest.pose(t, {
			p: [x, y + jump, z],
			turn: Math.PI - x * 0.05,
			seated: k === 0,
			squash: k > 0.75 ? arc(k, 0.75, 1) * 0.12 : 0,
			look: [x * -0.12, 0.1],
			mouth: { smile: 0.5, width: 0.35 },
			...extra,
			...(typeof extra.each === "function" ? extra.each(index, k, x) : {}),
		});
	});
}

function couple(cast, t, { npm = {}, packall = {} } = {}) {
	cast.npm.pose(t, {
		p: NPM_AT,
		turn: 0.72,
		look: [0.75, 0.05],
		mouth: { smile: 0.8, width: 0.4 },
		right: joined.right,
		left: joined.left,
		...npm,
	});
	cast.npm.blowVeil(t, 0);
	cast.packall.pose(t, {
		p: PACKALL_AT,
		turn: -0.72,
		look: [-0.75, 0.05],
		mouth: { smile: 0.7, width: 0.35 },
		right: joined.right,
		left: joined.left,
		...packall,
	});
}

function preside(cast, t, state = {}) {
	cast.officiant.pose(t, {
		p: [0, 0, -0.55],
		look: [0, -0.5],
		left: [0.33, 0.33, 0.66],
		right: [-0.33, 0.33, 0.66],
		mouth: { smile: 0.2, width: 0.3 },
		...state,
	});
}

const swoon = (t) => ({
	worry: 0.55,
	brows: 0.5,
	pupils: 1.22 + Math.sin(t * 3) * 0.03,
	lids: 1.1,
});

export const shots = [
	{
		id: "aisle",
		to: 2.9,
		place: "chapel",
		draw({ camera, cast, chapel, t, k }) {
			look(
				camera,
				[lerp(0.9, 0.25, k), lerp(3.5, 2.35, k), lerp(16.5, 10.4, k)],
				[0, lerp(2.6, 1.75, k), 0],
				42,
			);
			chapel.pose(t, 0);
			congregation(cast, t);
			couple(cast, t);
			preside(cast, t);
		},
	},
	{
		id: "vows",
		to: 6,
		place: "chapel",
		draw({ camera, cast, chapel, t, k }) {
			look(
				camera,
				plus([lerp(0.7, 0.2, k), 1.6, lerp(6.4, 5.6, k)], drift(t, 0.03)),
				[0, 0.82, 0],
				34,
			);
			chapel.pose(t, 0);
			const nod = smooth(t, 4.6, 4.9) - smooth(t, 5.1, 5.5);
			couple(cast, t, { npm: swoon(t), packall: { lean: nod * 0.12, brows: nod } });
			preside(cast, t, {
				mouth: { smile: 0.1, open: talk(t), width: 0.28 },
				look: [Math.sin(t * 1.6) * 0.5, -0.35],
				lean: Math.sin(t * 2.2) * 0.03,
			});
		},
	},
	{
		id: "npm-dewy",
		to: 8.3,
		place: "chapel",
		draw({ camera, cast, chapel, t, k }) {
			look(
				camera,
				plus([lerp(0.45, 0.2, k), 1.35, lerp(4.5, 4, k)], drift(t, 0.015)),
				[-0.85, 0.74, 1.2],
				32,
			);
			chapel.pose(t, 0);
			couple(cast, t, {
				npm: {
					...swoon(t),
					turn: 0.6,
					roll: Math.sin(t * 1.4) * 0.05,
					look: [0.7, 0.35],
					mouth: { smile: 1, width: 0.3 },
				},
			});
			preside(cast, t);
		},
	},
	{
		id: "packall-vow",
		to: 10.6,
		place: "chapel",
		draw({ camera, cast, chapel, t, k }) {
			look(
				camera,
				plus([lerp(-0.45, -0.2, k), 1.35, lerp(4.5, 4, k)], drift(t, 0.015)),
				[0.85, 0.74, 1.2],
				32,
			);
			chapel.pose(t, 0);
			const nod =
				Math.max(0, Math.sin((t - 9) * 9)) * smooth(t, 9, 9.2) * (1 - smooth(t, 10, 10.3));
			couple(cast, t, {
				packall: {
					turn: -0.6,
					lean: nod * 0.13,
					brows: 0.7,
					lids: 1.12,
					look: [-0.6, 0.15],
					mouth: { smile: 0.9, width: 0.4 },
				},
			});
			preside(cast, t);
		},
	},
	{
		id: "anyone",
		to: 13,
		place: "chapel",
		draw({ camera, cast, chapel, t, k }) {
			look(
				camera,
				plus([0, lerp(1.95, 1.85, k), lerp(4.3, 3.1, k)], drift(t, 0.012)),
				[0, lerp(1, 1.1, k), -0.5],
				31,
			);
			chapel.pose(t, 0);
			const peek = smooth(t, 12, 12.25);
			couple(cast, t, {
				npm: { look: [0.2, 0.1] },
				packall: { look: [-0.2, 0.1] },
			});
			preside(cast, t, {
				look: [
					lerp(0, Math.sin((t - 12) * 6), peek),
					lerp(-0.5, 0.05, smooth(t, 10.9, 11.3)),
				],
				mouth: { smile: -0.1, open: t < 12.1 ? talk(t) * 0.8 : 0, width: 0.24 },
				brows: smooth(t, 11.9, 12.2) * 1.1,
				lids: 1 + peek * 0.2,
			});
		},
	},
	{
		id: "objection",
		to: 15.5,
		place: "chapel",
		facing: -1,
		draw({ camera, cast, chapel, t }) {
			const slam = smooth(t, 13.25, 13.42);
			const shake = clamp(1 - (t - 13.35) / 0.55) * slam;
			const rush = pop(t, 13.62, 13.95);
			const jolt = [Math.sin(t * 71) * 0.09 * shake, Math.sin(t * 83) * 0.09 * shake, 0];
			look(
				camera,
				plus([0.3, lerp(1.5, 1.15, rush), lerp(9.2, 14.6, rush)], jolt),
				[0, lerp(2.1, 0.85, rush), lerp(20, 18.4, rush)],
				lerp(46, 38, rush),
				lerp(0, 0.06, rush),
			);
			chapel.pose(t, slam === 0 ? 0 : pop(t, 13.25, 13.6));
			cast.pypi.pose(t, {
				p: [0, arc(t, 13.35, 13.7) * 0.6, lerp(22.5, 18.4, smooth(t, 13.3, 13.7))],
				turn: Math.PI,
				roll: Math.sin(t * 30) * 0.02,
				squash: arc(t, 13.7, 13.95) * 0.16,
				right: mix([-0.7, 0.3, 0.2], [-0.72, 1.2, 0.42], rush),
				left: mix([0.7, 0.3, 0.2], [0.72, 1.05, 0.3], rush),
				look: [0, 0.05],
				worry: -0.55,
				brows: 0.35,
				lids: 1.18,
				mouth: {
					smile: 0.2,
					open: t < 15.1 ? 0.72 + Math.sin(t * 40) * 0.08 : 0.25,
					width: 0.5,
				},
			});
			congregation(cast, t, undefined, { turn: Math.PI });
		},
	},
	{
		id: "uproar",
		to: 17.6,
		place: "chapel",
		facing: -1,
		draw({ camera, cast, chapel, t, k }) {
			look(
				camera,
				plus([lerp(-0.6, 0.6, k), 3, lerp(-0.6, 0.6, k)], drift(t, 0.05)),
				[0, 1.1, 9],
				46,
			);
			chapel.pose(t, 1);
			cast.pypi.pose(t, {
				p: [0, 0, lerp(17.6, 13.4, smooth(t, 15.6, 17.5))],
				turn: Math.PI,
				walk: t * 11,
				worry: -0.3,
				mouth: { smile: 0.5, open: 0.4, width: 0.45 },
				right: [-0.75, 1.1, 0.3],
			});
			congregation(cast, t, (index) => clamp((t - 15.7 - random(index + 2) * 0.55) / 0.5), {
				each: (index, rise) => ({
					brows: rise * 1.1,
					worry: index % 2 ? 0.5 : -0.35,
					lids: 1 + rise * 0.25,
					look: [Math.sin(t * 5 + index) * 0.4, 0],
					mouth: {
						smile: rise ? -0.1 : 0.4,
						open: rise * (0.45 + 0.35 * talk(t, 1)),
						width: 0.36,
					},
					left:
						rise > 0.4
							? [0.72, 1.05 + Math.sin(t * 17 + index) * 0.16, 0.25]
							: undefined,
					right:
						rise > 0.4 && index % 2
							? [-0.72, 1.05 + Math.cos(t * 15 + index) * 0.16, 0.25]
							: undefined,
				}),
			});
		},
	},
	{
		id: "nervous",
		to: 19.6,
		place: "chapel",
		draw({ camera, cast, chapel, t, k }) {
			look(
				camera,
				plus([0.45, 1.3, lerp(3.9, 3.6, k)], drift(t, 0.012)),
				[0.8, 0.98, 1.2],
				33,
			);
			chapel.pose(t, 1);
			const toNpm = smooth(t, 18.35, 18.55);
			couple(cast, t, {
				packall: {
					turn: lerp(0.05, -0.55, toNpm),
					look: [lerp(Math.sin((t - 17.6) * 7) * 0.9, -0.95, toNpm), 0.05],
					brows: 0.8,
					worry: 0.95,
					lids: 1.2,
					pupils: 0.72,
					sweat: clamp((t - 18) / 1.3),
					mouth: { smile: 0.12, width: 0.46, teeth: true },
					squash: Math.sin(t * 34) * 0.006,
					left: [0.42, 0.12, 0.62],
					right: [-0.42, 0.12, 0.62],
				},
			});
			preside(cast, t, {
				brows: 1,
				lids: 1.2,
				look: [0.3, 0.1],
				mouth: { smile: -0.4, open: 0.25, width: 0.15 },
			});
		},
	},
	{
		id: "keys",
		to: 23,
		place: "chapel",
		draw({ camera, cast, chapel, t, k }) {
			look(
				camera,
				plus([-0.25, 1.4, lerp(4.4, 4, k)], drift(t, 0.012)),
				[-0.55, 0.84, 1.2],
				34,
			);
			chapel.pose(t, 1);
			const grin = smooth(t, 20.15, 20.4);
			const up = pop(t, 20.4, 20.75);
			const jingle = Math.sin(t * 24) * (t > 20.4 ? 1 : 0);
			const cool = pop(t, 22.35, 22.6);
			couple(cast, t, {
				npm: {
					turn: 0.35,
					look: [lerp(0.8, 0.45, grin), 0],
					brows: grin * 0.6 + Math.max(0, Math.sin(t * 9)) * 0.4 * smooth(t, 21.9, 22),
					worry: -0.25 * grin,
					lids: lerp(1.05, 0.72, grin),
					mouth: {
						smile: lerp(0, 1, grin),
						open: t > 20.95 && t < 21.75 ? 0.3 + talk(t) * 0.5 : 0.1 * grin,
						width: lerp(0.25, 0.62, grin),
						teeth: grin > 0.5 && !(t > 20.95 && t < 21.75),
					},
					left: mix([0.66, 0.2, 0.2], [0.82, 0.88 + jingle * 0.03, 0.42], up),
					right: [-0.62, 0.12, 0.3],
					roll: -0.06 * grin,
				},
			});
			cast.npm.keys.visible = t > 20.2;
			cast.npm.shades.visible = t > 22.35;
			cast.npm.shades.position.y = lerp(0.75, 0.01, cool);
			preside(cast, t, {
				brows: 1,
				lids: 1.2,
				look: [-0.7, 0.1],
				mouth: { smile: -0.3, open: 0.2, width: 0.15 },
			});
		},
	},
	{
		id: "all-aboard",
		to: 27.2,
		place: "road",
		draw(stage) {
			const { camera, t } = stage;
			const away = smooth(t, 26.55, 27.2);
			look(
				camera,
				plus(
					[lerp(5.6, 5, smooth(t, 23, 26)), 2.7, lerp(12.6, 12, smooth(t, 23, 26))],
					drift(t, 0.03),
				),
				[lerp(-0.1, 0.4, away), 1.5, lerp(4.4, 6.2, away)],
				lerp(35, 39, away),
			);
			const land = [24.25, 25.15].map(
				(at) => arc(t, at, at + 0.35) * Math.cos((t - at) * 16),
			);
			drive(stage, {
				z: 5 + away ** 2 * 5,
				speed: smooth(t, 26.3, 26.8),
				bounce: land[0] + land[1],
				boarding: true,
			});
			stage.countryside.pose(t, { z: 2, amount: smooth(t, 23, 23.4) * 0.8 });
			pursue(stage, {
				count: t < 25 ? 0 : 12,
				at: (index) => [
					((index % 4) - 1.5) * 0.95 * smooth(t, 25.4, 26.6),
					lerp(-9.5, 0.4, clamp((t - 25.2 - index * 0.09) / 1.7)) -
						Math.floor(index / 4) * 0.7,
				],
			});
		},
	},
	{
		id: "getaway",
		to: 30.4,
		place: "road",
		draw(stage) {
			const { camera, t, k } = stage;
			const z = 10 + (t - 27.2) * 13;
			look(
				camera,
				plus(
					[
						lerp(7.6, 6.4, k),
						lerp(2.1, 3.1, k),
						z + lerp(3.4, -10, smooth(t, 27.3, 30.3)),
					],
					drift(t, 0.06),
				),
				[0.2, 1.05, z - 3.2],
				lerp(46, 50, k),
			);
			drive(stage, { z, speed: 1 });
			stage.countryside.pose(t, { z: z - 4, amount: 0.7 });
			pursue(stage, { count: 12, at: (index) => pack(index, t, z - 8.2) });
		},
	},
	{
		id: "windscreen",
		to: 33,
		place: "road",
		draw(stage) {
			const { camera, t, k } = stage;
			const z = 60 + (t - 30.4) * 13;
			look(
				camera,
				plus(
					[lerp(1.9, -0.6, k), lerp(2.5, 2.75, k), z + lerp(6.6, 7.2, k)],
					drift(t, 0.05),
				),
				[0, 1.62, z - 1],
				lerp(39, 41, k),
			);
			drive(stage, { z, speed: 1 });
			stage.countryside.pose(t, { z: z - 5, amount: 0.35 });
			pursue(stage, {
				count: 12,
				at: (index) => pack(index, t, z - 7.4 - Math.sin(t * 2) * 0.5),
			});
		},
	},
	{
		id: "sunset",
		to: 35.2,
		place: "road",
		draw(stage) {
			const { camera, t, k } = stage;
			const z = 120 + (t - 33) * 13;
			look(
				camera,
				plus(
					[
						lerp(-0.9, -0.3, k),
						lerp(2.5, 5.2, k),
						z - lerp(9.6, 17.5, smooth(t, 33.2, 35.2)),
					],
					drift(t, 0.05),
				),
				[0, lerp(1.4, 2.3, k), z + 4],
				43,
			);
			drive(stage, { z, speed: 1 });
			stage.countryside.pose(t, { z: z - 2, amount: 0.4 });
			pursue(stage, { count: 12, at: (index) => pack(index, t, z - 9.4) });
		},
	},
	{ id: "end-card", to: 37.7, place: "card", draw() {} },
	{ id: "wordmark", to: 39.6, place: "card", draw() {} },
];

/** The running crowd's formation, `lead` being the front row. */
const pack = (index, t, lead) => [
	((index % 4) - 1.5) * 1.35 + wander(t * 0.8, index) * 0.3,
	lead - Math.floor(index / 4) * 1.5 - random(index) * 0.7 + wander(t * 0.7, index + 5) * 0.45,
];

function pursue({ cast, t }, { count, at }) {
	cast.guests.slice(0, count).forEach((guest, index) => {
		const [x, z] = at(index);
		const leap = Math.max(0, Math.sin(t * 2.3 + index * 1.7) - 0.8) * 2.2;
		guest.pose(t, {
			p: [x, leap, z],
			turn: Math.sin(t * 2 + index) * 0.09,
			walk: t * 19 + index * 1.3,
			lean: 0.2,
			brows: 0.8,
			worry: index % 3 ? 0.6 : -0.3,
			lids: 1.15,
			look: [x * -0.1, 0.15],
			mouth: { smile: 0.2, open: 0.5 + Math.sin(t * 9 + index) * 0.25, width: 0.42 },
			left: [0.55, 0.78 + Math.sin(t * 14 + index) * 0.18, 0.75],
			right: [-0.55, 0.78 + Math.cos(t * 13 + index) * 0.18, 0.75],
		});
	});
}

/** npm keeps the wheel in every shot. Packall rides beside it and PyPI in the back. */
function drive({ cast, car, t }, { z, speed, bounce = 0, boarding = false }) {
	car.pose(t, { z, travel: z, speed, bounce });
	const jolt = Math.sin(t * 23 + 1) * 0.02 * speed;
	const sway = Math.sin(t * 1.7) * 0.05 * speed;
	const settled = { p: [-0.55, 0.95 + jolt, z + 0.02], seated: true, scale: 0.86 };

	cast.npm.pose(t, {
		p: [0.55, 0.95 + jolt - bounce * 0.05, z + 0.02],
		seated: true,
		scale: 0.86,
		turn: boarding
			? lerp(0.1, -0.3, smooth(t, 23.4, 23.7) - smooth(t, 25.6, 25.9))
			: 1.15 * (smooth(t, 27.9, 28.2) - smooth(t, 29.5, 29.8)),
		roll: sway,
		left: [0.27, 0.16 + Math.sin(t * 5) * 0.06 * speed, 0.72],
		right: [-0.27, 0.16 - Math.sin(t * 5) * 0.06 * speed, 0.72],
		mouth: { smile: 1, open: 0.18, width: 0.6, teeth: true },
		brows: 0.4,
	});
	cast.npm.shades.visible = true;
	cast.npm.shades.position.y = 0.01;
	cast.npm.blowVeil(t, 0.12 + speed * 0.85);

	const hop = (from, to, start, end, height, run) => {
		if (t < start) {
			const k = clamp((t - run[0]) / (start - run[0]));
			return {
				p: mix(run[1], from, k),
				walk: t * 17,
				turn: Math.atan2(from[0] - run[1][0], from[2] - run[1][2]),
			};
		}
		const k = clamp((t - start) / (end - start));
		const p = mix(from, to, k);
		p[1] += arc(k, 0, 1) * height;
		return {
			p,
			seated: k > 0.8,
			tuck: 0.35,
			scale: lerp(1, 0.86, k),
			turn: k < 1 ? lerp(1.2, 0, k) : 0,
			roll: arc(k, 0, 1) * -0.25,
		};
	};
	const packallAt = boarding
		? hop([-2.3, 0, z - 0.2], settled.p, 23.85, 24.25, 1.5, [22.6, [-0.7, 0, -7]])
		: settled;
	cast.packall.pose(t, {
		roll: sway,
		...packallAt,
		look: boarding ? [0.6, 0.1] : [Math.sin(t * 2.1) * 0.6, 0.1],
		brows: 0.8,
		worry: boarding ? 0.4 : 0.15,
		lids: 1.12,
		mouth: { smile: 0.9, open: 0.35 + Math.sin(t * 6) * 0.15, width: 0.5 },
		left: speed > 0.2 ? [0.5, 0.3, 0.55] : undefined,
		right: speed > 0.2 ? [-0.75, 1.15 + Math.sin(t * 11) * 0.12, 0.05] : undefined,
	});

	const back = [0, 1.2 + jolt + (boarding ? 0 : Math.max(0, Math.sin(t * 6)) * 0.12), z - 1.35];
	const pypiAt = boarding
		? hop([-2.2, 0, z - 2.1], back, 24.65, 25.15, 1.9, [23.4, [-0.2, 0, -7.5]])
		: { p: back, seated: true, scale: 0.86 };
	cast.pypi.pose(t, {
		roll: sway * 1.5,
		...pypiAt,
		look: [Math.sin(t * 1.7) * 0.5, 0.2],
		brows: 1,
		lids: 1.15,
		mouth: { smile: 1, open: 0.62 + Math.sin(t * 8) * 0.15, width: 0.55 },
		left: [0.74, 1.15 + Math.sin(t * 12) * 0.14, 0.1],
		right: [-0.74, 1.15 + Math.cos(t * 12) * 0.14, 0.1],
	});
}
