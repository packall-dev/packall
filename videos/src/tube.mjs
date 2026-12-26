import * as THREE from "three";

const SEGMENTS = 14;
const SIDES = 8;

/** A bendable tube. `bend` moves it, which costs less than a new `TubeGeometry` every frame. */
export function createTube(material) {
	const geometry = new THREE.BufferGeometry();
	const count = (SEGMENTS + 1) * SIDES;
	geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
	geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
	const index = [];
	for (let i = 0; i < SEGMENTS; i++) {
		for (let j = 0; j < SIDES; j++) {
			const a = i * SIDES + j;
			const b = i * SIDES + ((j + 1) % SIDES);
			index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
		}
	}
	geometry.setIndex(index);
	const mesh = new THREE.Mesh(geometry, material);
	mesh.castShadow = true;
	mesh.frustumCulled = false;
	return mesh;
}

const point = new THREE.Vector3();
const tangent = new THREE.Vector3();
const side = new THREE.Vector3();
const up = new THREE.Vector3();
const normal = new THREE.Vector3();
const reference = new THREE.Vector3(0.13, 0.21, 0.97);

export function bend(mesh, from, control, to, radius) {
	const { position, normal: normals } = mesh.geometry.attributes;
	for (let i = 0; i <= SEGMENTS; i++) {
		const k = i / SEGMENTS;
		for (const axis of ["x", "y", "z"]) {
			point[axis] =
				(1 - k) ** 2 * from[axis] + 2 * k * (1 - k) * control[axis] + k ** 2 * to[axis];
			tangent[axis] =
				2 * (1 - k) * (control[axis] - from[axis]) + 2 * k * (to[axis] - control[axis]);
		}
		tangent.normalize();
		side.crossVectors(tangent, reference).normalize();
		up.crossVectors(side, tangent);
		for (let j = 0; j < SIDES; j++) {
			const angle = (j / SIDES) * Math.PI * 2;
			normal.copy(side).multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
			const at = i * SIDES + j;
			normals.setXYZ(at, normal.x, normal.y, normal.z);
			position.setXYZ(
				at,
				point.x + normal.x * radius,
				point.y + normal.y * radius,
				point.z + normal.z * radius,
			);
		}
	}
	position.needsUpdate = true;
	normals.needsUpdate = true;
}
