import { lockedKey } from "../src/lockfile/key.js";
import type { LockedEdge, LockedPackage, LockedRoot, LockedTree } from "../src/lockfile/types.js";

/** The labels an edge between two locked packages may carry. */
const EDGE_LABELS = ["prod", "optional", "peer"] as const;

/** The labels a root may carry: an edge's, or `dev` for one only development needs. */
const ROOT_LABELS = [...EDGE_LABELS, "dev"] as const;

/** Splits `name@version` at the last `@`, so a scoped name keeps its own, and adds `rest`. */
const pinned = <Rest>(text: string, rest: Rest) => {
	const at = text.lastIndexOf("@");
	return { name: text.slice(0, at), version: text.slice(at + 1), ...rest };
};

/** The edge with this label that pins `text`, a `name@version`. Only an `optional` one may fail. */
const edge = (text: string, label: string): LockedEdge => {
	const pin = pinned(text, {});
	return {
		...pin,
		requirement: pin.version,
		optional: label === "optional",
		label,
		metadata: undefined,
	};
};

/** One dependency of a locked package: `name@version`, a required edge unless it says otherwise. */
type EdgeInput = string | { readonly [Label in (typeof EDGE_LABELS)[number]]?: string };

/** One direct dependency of the project: `name@version` and the range that asked for it. */
type RootInput = { readonly [Label in (typeof ROOT_LABELS)[number]]?: string } & {
	readonly specifier: string;
};

const edgesOf = (input: EdgeInput): ReadonlyArray<LockedEdge> => {
	if (typeof input === "string") return [edge(input, "prod")];

	return EDGE_LABELS.flatMap((label) => {
		const pin = input[label];
		return pin === undefined ? [] : edge(pin, label);
	});
};

const root = (text: string, label: string, specifier: string): LockedRoot => ({
	...edge(text, label),
	dev: label === "dev",
	specifier,
});

const rootsOf = (input: RootInput): ReadonlyArray<LockedRoot> =>
	ROOT_LABELS.flatMap((label) => {
		const pin = input[label];
		return pin === undefined ? [] : root(pin, label, input.specifier);
	});

/**
 * A pinned graph as a lockfile reader would hand it over, written out directly
 * because reading lockfiles belongs to the ecosystems.
 *
 * `packages` maps each `name@version` to its dependencies.
 */
export const lockedTree = (input: {
	readonly roots: ReadonlyArray<RootInput>;
	readonly packages: Readonly<Record<string, ReadonlyArray<EdgeInput>>>;
	readonly warnings?: ReadonlyArray<string>;
	readonly incomplete?: ReadonlyArray<string>;
}): LockedTree => ({
	format: "npm",
	lockfileVersion: "3",
	path: "package-lock.json",
	importer: undefined,
	packages: new Map(
		Object.entries(input.packages).map(([key, edges]): [string, LockedPackage] => {
			const pkg = pinned(key, { dependencies: edges.flatMap(edgesOf) });
			return [lockedKey(pkg.name, pkg.version), pkg];
		}),
	),
	roots: input.roots.flatMap(rootsOf),
	warnings: input.warnings ?? [],
	incomplete: input.incomplete ?? [],
});
