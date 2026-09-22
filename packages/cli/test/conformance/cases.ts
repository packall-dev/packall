import { join } from "node:path";

import { Layouts } from "@packall/core";

/** The project `--file` reads: a package.json beside the lockfile that pins it. */
const PROJECT_DIR = join(import.meta.dirname, "__fixtures__", "project");

type Case = {
	/** Names the snapshot file, so it is stable and readable in a diff. */
	readonly name: string;
	readonly args: ReadonlyArray<string>;
};

/** The same input in every layout, which is where output shape is decided. */
const inEveryLayout = (name: string, args: ReadonlyArray<string>): ReadonlyArray<Case> =>
	Layouts.map((layout) => ({
		name: `${name}-${layout}`,
		args: [...args, "--layout", layout],
	}));

/**
 * What the npm flow produces, held still.
 *
 * Every spec is an exact pin and every answer comes from a recorded packument,
 * so a case's output is a function of the code alone. A case earns its place
 * by covering a rule that decides *shape*: how a name becomes a path, which
 * packages a filter keeps, how two specs that want one archive are settled.
 */
export const cases: ReadonlyArray<Case> = [
	...inEveryLayout("unscoped", ["react@18.2.0"]),
	...inEveryLayout("scoped", ["@types/react@18.2.0"]),
	// The scope is dropped from a registry file name and kept in a flat one,
	// which is the only thing standing between these two on disk.
	...inEveryLayout("scoped-beside-unscoped", ["@types/react@18.2.0", "react@18.2.0"]),
	...inEveryLayout("platform-linux", ["esbuild@0.23.0", "--platform", "linux-x64"]),
	...inEveryLayout("lockfile", ["--file", join(PROJECT_DIR, "package.json")]),

	{ name: "platform-several", args: ["esbuild@0.23.0", "--platform", "win32-x64,darwin-arm64"] },
	// Two specs, one version: one archive, and the summary says so.
	{ name: "duplicate-spec", args: ["react@18.2.0", "react@18.2.0"] },
	{ name: "converging-specs", args: ["react@18.2.0", "react@^18.2.0"] },
	{ name: "all-versions", args: ["js-tokens@3.x", "--all-versions"] },
	{ name: "dry-run", args: ["react@18.2.0", "--dry-run"] },

	{ name: "json-unscoped", args: ["react@18.2.0", "--json"] },
	{ name: "json-platform", args: ["esbuild@0.23.0", "--platform", "linux-x64", "--json"] },
	{ name: "json-flat", args: ["@types/react@18.2.0", "--layout", "flat", "--json"] },
	{ name: "json-dry-run", args: ["react@18.2.0", "--dry-run", "--json"] },
];
