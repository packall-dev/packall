import type { Host } from "@packall/host";
import type { Scenario, Selection } from "./scenario";

const revision: string = import.meta.env.VITE_INSPECTION_REVISION || "local";
const editions = { host: "0.0.0", plugin: "0.0.0", npm: "0.6.1", pypi: "0.0.0" };

export type Build = {
	id: string;
	revision: string;
	editions: typeof editions;
	uv: string;
	format: number;
	load: () => Promise<{ propose: (scenario: Scenario) => Host.Inspection | string }>;
};

function example(uv: string, load: Build["load"]): Build {
	return { id: `next-${revision}-example-uv-${uv}`, revision, editions, uv, format: 1, load };
}

export const current = example("2.0.0", () => import("./uv-two"));
export const previous = example("1.0.0", () => import("./uv-one"));
export const catalog = [current, previous];

const retiredBuilds: readonly string[] = [];

export function lookup(id: string, format: number, retired: readonly string[] = retiredBuilds) {
	if (retired.includes(id)) return "This build was retired for safety.";
	const build = catalog.find((entry) => entry.id === id);
	if (!build) return "The exact build is unavailable. A moving preview may have changed.";
	if (build.format !== format) return "This build cannot read the scenario format.";
	return build;
}

export function select(selection: Selection) {
	const primary = lookup(selection.build, selection.format);
	if (typeof primary === "string") return primary;
	if (selection.compare === null) return [primary];
	const secondary = lookup(selection.compare, selection.format);
	if (typeof secondary === "string") return secondary;
	return [primary, secondary];
}
