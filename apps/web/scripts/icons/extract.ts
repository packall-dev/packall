import { z } from "zod";

import type { Artwork } from "./catalog.ts";

const Dimensions = z.object({
	left: z.number().optional(),
	top: z.number().optional(),
	width: z.number().positive().optional(),
	height: z.number().positive().optional(),
});
const Shape = Dimensions.extend({
	hFlip: z.boolean().optional(),
	vFlip: z.boolean().optional(),
	rotate: z.int().optional(),
});
const Collection = Dimensions.extend({
	prefix: z.string(),
	info: z.object({
		name: z.string(),
		author: z.object({ name: z.string(), url: z.string().optional() }),
		license: z.object({
			title: z.string(),
			spdx: z.string().optional(),
			url: z.string().optional(),
		}),
	}),
	icons: z.record(z.string(), Shape.extend({ body: z.string() })),
	aliases: z.record(z.string(), Shape.extend({ parent: z.string() })).optional(),
});

function resolveIcon(set: z.infer<typeof Collection>, name: string) {
	const chain = new Set<z.infer<typeof Shape>>();
	let key = name;
	while (set.aliases && Object.hasOwn(set.aliases, key)) {
		const alias = set.aliases[key];
		if (!alias || chain.has(alias)) return;
		chain.add(alias);
		key = alias.parent;
	}
	if (!Object.hasOwn(set.icons, key)) return;
	const icon = set.icons[key];
	if (!icon) return;
	return { body: icon.body, shapes: [icon, ...[...chain].toReversed()] };
}

function bounds({ left = 0, top = 0, width = 16, height = 16 }: z.infer<typeof Dimensions>) {
	return { left, top, width, height };
}

function svgFor(set: z.infer<typeof Collection>, name: string) {
	const icon = resolveIcon(set, name);
	if (!icon) return;
	const size = bounds(set);
	let { body } = icon;
	for (const shape of icon.shapes) {
		const {
			left = size.left,
			top = size.top,
			width = size.width,
			height = size.height,
			rotate = 0,
			hFlip,
			vFlip,
		} = shape;
		Object.assign(size, { left, top, width, height });
		if (!hFlip && !vFlip && !rotate) continue;
		if (rotate % 2) Object.assign(size, { width: height, height: width });
		const transform = [
			`translate(${left + size.width / 2} ${top + size.height / 2})`,
			`rotate(${rotate * 90})`,
			`scale(${hFlip ? -1 : 1} ${vFlip ? -1 : 1})`,
			`translate(${-left - width / 2} ${-top - height / 2})`,
		];
		body = `<g transform="${transform.join(" ")}">${body}</g>`;
	}
	return standaloneSvg(body, size);
}

function standaloneSvg(body: string, size: ReturnType<typeof bounds>) {
	const viewBox = [size.left, size.top, size.width, size.height].join(" ");
	const xlink = body.includes("xlink:") ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : "";
	return `<svg xmlns="http://www.w3.org/2000/svg"${xlink} viewBox="${viewBox}">${body}</svg>`;
}

export function extract(data: unknown, source: string, ids: readonly string[]) {
	const set = Collection.parse(data);
	const { name, author, license } = set.info;
	const catalog: Record<string, Artwork> = {};
	for (const id of ids) {
		if (!id.startsWith(set.prefix + ":")) continue;
		const svg = svgFor(set, id.slice(set.prefix.length + 1));
		if (!svg) continue;
		catalog[id] = {
			svg,
			collection: name,
			author: [author.name, author.url].filter(Boolean).join(" "),
			license: [license.spdx ?? license.title, license.url].filter(Boolean).join(" "),
			source,
		};
	}
	return catalog;
}
