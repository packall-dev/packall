import { lockedKey } from "../src/lockfile/key.js";
import type { LockedEdge, LockedPackage, LockedRoot, LockedTree } from "../src/lockfile/types.js";
import type { ValueOf } from "../src/types/value-of.js";

/** The labels an edge between two locked packages may carry. */
const EdgeLabel = {
	Prod: "prod",
	Optional: "optional",
	Peer: "peer",
} as const;

type EdgeLabel = ValueOf<typeof EdgeLabel>;

/** The labels a root may carry: an edge's, or `dev` for one only development needs. */
const RootLabel = {
	...EdgeLabel,
	Dev: "dev",
} as const;

type RootLabel = ValueOf<typeof RootLabel>;

/** Splits `name@version` at the last `@`, so a scoped name keeps its own, and adds `rest`. */
const pinned = <Rest>(text: string, rest: Rest) => {
	const at = text.lastIndexOf("@");
	return { name: text.slice(0, at), version: text.slice(at + 1), ...rest };
};

/** The edge with this label that pins `text`, a `name@version`. Only an `optional` one may fail. */
const edge = (text: string, label: RootLabel): LockedEdge => {
	const pin = pinned(text, {});
	return {
		...pin,
		requirement: pin.version,
		optional: label === RootLabel.Optional,
		label,
		metadata: undefined,
	};
};

/** One dependency of a locked package: `name@version`, a required edge unless it says otherwise. */
type EdgeInput = string | { readonly [Label in EdgeLabel]?: string };

/** One direct dependency of the project: `name@version` and the range that asked for it. */
type RootInput = { readonly [Label in RootLabel]?: string } & {
	readonly specifier: string;
};

const edgesOf = (input: EdgeInput): ReadonlyArray<LockedEdge> => {
	if (typeof input === "string") return [edge(input, EdgeLabel.Prod)];

	return Object.values(EdgeLabel).flatMap((label) => {
		const pin = input[label];
		return pin === undefined ? [] : edge(pin, label);
	});
};

const root = (text: string, label: RootLabel, specifier: string): LockedRoot => ({
	...edge(text, label),
	dev: label === RootLabel.Dev,
	specifier,
});

const rootsOf = (input: RootInput): ReadonlyArray<LockedRoot> =>
	Object.values(RootLabel).flatMap((label) => {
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
