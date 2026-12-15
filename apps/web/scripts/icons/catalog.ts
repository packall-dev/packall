import { createHash } from "node:crypto";

import type { Plugin } from "@packall/plugin";
import { appConfig } from "../../src/configs/app.config.ts";

export type Artwork = {
	svg: string;
	collection: string;
	author: string;
	license: string;
	source: string;
};

type Approval = { sha256: string; notice?: string };

export function requestedIds(displays: Record<string, Plugin.Details["display"]>) {
	const ids = new Set<string>();
	for (const display of Object.values(displays)) {
		if (display?.icon?.includes(":")) ids.add(display.icon);
	}
	return [...ids].toSorted();
}

export function fingerprint(id: string, artwork: Artwork) {
	const { svg, collection, author, license, source } = artwork;
	return createHash("sha256")
		.update(JSON.stringify([id, svg, collection, author, license, source]))
		.digest("hex");
}

export function selectIcons(
	displays: Record<string, Plugin.Details["display"]>,
	catalog: Record<string, Artwork>,
	approvals: Record<string, Approval>,
) {
	const images: Record<string, string> = {};
	const files = new Map<string, string>();
	const warnings: string[] = [];
	const notices = new Set<string>([
		"Logos and names belong to their respective owners. Their use does not imply endorsement.",
		`For corrections or removal requests, contact the maintainers at ${appConfig.source.url}/-/issues.`,
	]);
	if (Object.hasOwn(displays, "npm")) notices.add("npm is a registered trademark of npm, Inc.");
	for (const id of requestedIds(displays)) {
		const artwork = Object.hasOwn(catalog, id) ? catalog[id] : undefined;
		if (!artwork) {
			warnings.push(
				`Missing ${id}. Run pnpm --filter @packall/web icons:sync or use a generic icon.`,
			);
			continue;
		}
		const approval = Object.hasOwn(approvals, id) ? approvals[id] : undefined;
		if (!approval || approval.sha256 !== fingerprint(id, artwork)) {
			warnings.push(
				`Unapproved ${id}. Review the artwork and license in scripts/icons/catalog.json before updating approvals.json.`,
			);
			continue;
		}
		// The digest covers the exact reviewed bytes and their attribution.
		const file = `${approval.sha256}.svg`;
		files.set(file, artwork.svg);
		images[id] = "/runner-icons/" + file;
		notices.add(
			[
				`Iconify — ${artwork.collection}`,
				artwork.author,
				artwork.license,
				artwork.source,
			].join("\n"),
		);
		if (approval.notice) notices.add(approval.notice);
	}
	return { files, images, notices: [...notices].join("\n\n") + "\n", warnings };
}
