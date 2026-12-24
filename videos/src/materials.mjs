import * as THREE from "three";

export const toy = (color, options = {}) =>
	new THREE.MeshPhysicalMaterial({
		color,
		roughness: 0.45,
		clearcoat: 0.35,
		clearcoatRoughness: 0.4,
		...options,
	});

export const matte = (color, options = {}) =>
	new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...options });

export const chrome = new THREE.MeshStandardMaterial({
	color: "#e8ebef",
	metalness: 1,
	roughness: 0.18,
});

export const glow = (color, strength = 1) =>
	new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength) });

/** Text on a transparent plane. `draw` receives a 2D context and the canvas size. */
export function decal(width, height, draw, pixelsPerUnit = 512) {
	const canvas = document.createElement("canvas");
	canvas.width = Math.round(width * pixelsPerUnit);
	canvas.height = Math.round(height * pixelsPerUnit);
	// Chrome's GPU canvas dropped blocks from the first glyph of some labels.
	draw(canvas.getContext("2d", { willReadFrequently: true }), canvas.width, canvas.height);
	const map = new THREE.CanvasTexture(canvas);
	map.colorSpace = THREE.SRGBColorSpace;
	map.anisotropy = 8;
	return new THREE.Mesh(
		new THREE.PlaneGeometry(width, height),
		new THREE.MeshStandardMaterial({
			map,
			transparent: true,
			depthWrite: false,
			roughness: 0.7,
		}),
	);
}

export const label = (text, options) => {
	const { width, height, color, font = "Fredoka", weight = 600, scale = 0.7, back } = options;
	return decal(width, height, (context, w, h) => {
		if (back !== undefined) {
			context.fillStyle = back;
			context.beginPath();
			context.roundRect(4, 4, w - 8, h - 8, h * 0.18);
			context.fill();
		}
		context.fillStyle = color;
		context.textAlign = "center";
		context.textBaseline = "middle";
		context.font = `${weight} ${h * scale}px "${font}"`;
		context.fillText(text, w / 2, h * 0.54, w * 0.92);
	});
};

export function add(parent, geometry, material, position = [0, 0, 0], rotation = [0, 0, 0]) {
	const mesh = new THREE.Mesh(geometry, material);
	mesh.position.set(...position);
	mesh.rotation.set(...rotation);
	mesh.castShadow = true;
	mesh.receiveShadow = true;
	parent.add(mesh);
	return mesh;
}
