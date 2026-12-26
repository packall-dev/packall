import { BufferTarget, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";

import { drawCaptions, parseCaptions } from "./captions.mjs";

const name = new URLSearchParams(location.search).get("film");
const { createFilm } = await import(`../${name}/film.mjs`);

const FPS = 30;
const WIDTH = 1920;
const HEIGHT = 1080;

await Promise.all([
	document.fonts.load('600 40px "Fredoka"'),
	document.fonts.load('700 40px "Fredoka"'),
	document.fonts.load('500 40px "JetBrains Mono"'),
	document.fonts.load('800 40px "JetBrains Mono"'),
]);
const cues = parseCaptions(await (await fetch(`./${name}/captions.vtt`)).text());

const stage = document.querySelector("#stage");
const context = stage.getContext("2d", { alpha: false });
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setSize(WIDTH, HEIGHT, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
const environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04);
scene.environment = environment.texture;
const camera = new THREE.PerspectiveCamera(40, WIDTH / HEIGHT, 0.1, 900);

const sky = new THREE.HemisphereLight();
const key = new THREE.DirectionalLight();
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.bias = -0.0008;
key.shadow.normalBias = 0.05;
key.shadow.radius = 5;
const rim = new THREE.DirectionalLight();
scene.add(sky, key, key.target, rim, rim.target);

/**
 * Sets the light for a shot. `focus` is the depth the shadows are sharpest at, and a `facing` of -1
 * moves the key light behind the subject for a camera that looks the other way.
 */
function setLights(
	{ environment: strength, exposure, sky: air, key: main, rim: edge, from, reach, facing = 1 },
	focus,
) {
	scene.environmentIntensity = strength;
	renderer.toneMappingExposure = exposure;
	sky.color.set(air[0]);
	sky.groundColor.set(air[1]);
	sky.intensity = air[2];
	key.color.set(main[0]);
	key.intensity = main[1];
	rim.color.set(edge[0]);
	rim.intensity = edge[1];
	key.target.position.set(0, 0, focus);
	key.position.set(from[0], from[1], focus + from[2] * facing);
	rim.target.position.set(0, 1, focus);
	rim.position.set(6, 5, focus - 12 * facing);
	Object.assign(key.shadow.camera, {
		left: -reach,
		right: reach,
		top: reach,
		bottom: -reach,
		near: 0.5,
		far: 60,
	});
	key.shadow.camera.updateProjectionMatrix();
}

const film = createFilm({ scene, camera, lights: { set: setLights } });
const frames = Math.round(film.shots.at(-1).to * FPS);

const composer = new EffectComposer(
	renderer,
	new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType, samples: 4 }),
);
const bloom = new UnrealBloomPass(new THREE.Vector2(WIDTH / 2, HEIGHT / 2), 0.16, 0.5, 1.05);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(bloom);
composer.addPass(new OutputPass());

const vignette = context.createRadialGradient(960, 520, 560, 960, 540, 1180);
vignette.addColorStop(0, "rgb(20 8 20 / 0)");
vignette.addColorStop(1, "rgb(20 8 20 / 0.42)");

function drawFrame(frame) {
	const t = frame / FPS;
	const index = film.shots.findIndex(({ to }) => t < to - 1e-6);
	const shot = film.shots.at(index);
	const from = index > 0 ? film.shots[index - 1].to : 0;
	// A card has no scene behind it, and its caption paints the whole frame.
	if (shot.place !== "card") {
		film.draw(shot, t, (t - from) / (shot.to - from));
		composer.render();
		context.drawImage(renderer.domElement, 0, 0);
		context.fillStyle = vignette;
		context.fillRect(0, 0, WIDTH, HEIGHT);
		film.overlay?.(context, shot, t);
	}
	drawCaptions(context, cues, t);
}

async function encode() {
	const target = new BufferTarget();
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
	const source = new CanvasSource(stage, {
		codec: "avc",
		bitrate: 14_000_000,
		keyFrameInterval: 1,
	});
	output.addVideoTrack(source, { frameRate: FPS });
	await output.start();
	for (let frame = 0; frame < frames; frame++) {
		drawFrame(frame);
		// `add` waits while the encoder is busy, so frames never pile up in memory.
		// oxlint-disable-next-line no-await-in-loop -- frames go in one at a time, in order
		await source.add(frame / FPS, 1 / FPS);
	}
	await output.finalize();
	await fetch("/film", { method: "POST", body: target.buffer });
}

/** One JPEG for each second asked for, then a contact sheet of them all. */
function stills(seconds) {
	const columns = 3;
	const sheet = new OffscreenCanvas(columns * 640, Math.ceil(seconds.length / columns) * 360);
	const sheetContext = sheet.getContext("2d");
	const images = seconds.map((second, index) => {
		drawFrame(Math.round(second * FPS));
		const at = [(index % columns) * 640, Math.floor(index / columns) * 360];
		sheetContext.drawImage(stage, ...at, 640, 360);
		return stage.toDataURL("image/jpeg", 0.88);
	});
	stage.height = sheet.height;
	context.drawImage(sheet, 0, 0);
	images.push(stage.toDataURL("image/jpeg", 0.85));
	stage.height = HEIGHT;
	return images;
}

window.film = { stills, encode, fps: FPS, frames };
