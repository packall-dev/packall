export const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const mix = (a, b, k) => a.map((value, index) => lerp(value, b[index], k));

/** 0 before `from`, 1 after `to`, eased between them. */
export function smooth(t, from, to) {
	const k = clamp((t - from) / (to - from));
	return k * k * (3 - 2 * k);
}

/** As `smooth`, but it overshoots 1 before it settles. */
export function pop(t, from, to) {
	const k = clamp((t - from) / (to - from)) - 1;
	return 1 + 2.7 * k ** 3 + 1.7 * k ** 2;
}

/** A height that leaves the ground at `from` and lands at `to`. */
export function arc(t, from, to) {
	const k = clamp((t - from) / (to - from));
	return 4 * k * (1 - k);
}

/** A repeatable value between 0 and 1. A frame must come out the same on every render. */
export function random(seed) {
	const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
	return x - Math.floor(x);
}

/** Smooth wandering between -1 and 1. */
export const wander = (t, seed) =>
	(Math.sin(t * 1.3 + seed * 7) + Math.sin(t * 2.1 + seed * 3) + Math.sin(t * 3.7 + seed)) / 3;
