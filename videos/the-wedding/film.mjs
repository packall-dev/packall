import { createCar } from "./car.mjs";
import { createCast } from "./cast.mjs";
import { createChapel, createCountryside } from "./sets.mjs";
import { shots } from "./shots.mjs";

export function createFilm({ scene, camera, lights }) {
	const chapel = createChapel();
	const countryside = createCountryside();
	const cast = createCast();
	const car = createCar();
	const everyone = [cast.packall, cast.npm, cast.pypi, cast.officiant, ...cast.guests];
	const actors = [chapel, countryside, car, ...everyone].map(({ root }) => root);
	scene.add(...actors);

	/** A shot poses what it shows, which also makes it visible. */
	function draw(shot, t, k) {
		for (const actor of actors) {
			actor.visible = false;
		}
		cast.npm.keys.visible = false;
		cast.npm.shades.visible = false;
		shot.draw({ camera, cast, car, chapel, countryside, t, k });
		dangleKeys(cast.npm, t);
		if (shot.place === "chapel") {
			const focus = Math.min(Math.max(camera.position.z, 2), 13);
			lights.set({ ...CHAPEL, facing: shot.facing }, focus);
		} else {
			lights.set(SUNSET, car.root.position.z - 3);
		}
	}
	return { shots, draw };
}

const CHAPEL = {
	environment: 0.22,
	exposure: 0.86,
	sky: ["#fff0dc", "#b98a72", 0.62],
	key: ["#ffe2ba", 2.5],
	rim: ["#ffb7a0", 1.1],
	from: [-5, 11, 9],
	reach: 11,
};

const SUNSET = {
	environment: 0.3,
	exposure: 0.8,
	sky: ["#cfe0ff", "#a5b57c", 0.75],
	key: ["#ffd09a", 3.3],
	rim: ["#ff9e6e", 1.5],
	from: [-13, 15, 14],
	reach: 17,
};

function dangleKeys({ keys, arms }, t) {
	keys.position.copy(arms[1].hand.position);
	keys.position.y -= 0.1;
	keys.position.z += 0.08;
	keys.rotation.set(0, 0, Math.sin(t * 24) * 0.22);
	for (const [index, blade] of keys.blades.entries()) {
		blade.rotation.z = blade.userData.angle + Math.sin(t * 26 + index * 2) * 0.35;
	}
}
