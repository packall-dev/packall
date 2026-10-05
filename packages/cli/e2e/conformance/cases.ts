import { join } from "node:path";

import { Layouts } from "@packall/core";

const FIXTURE_DIR = join(import.meta.dirname, "__fixtures__");

/** The project `--file` reads: a package.json beside the lockfile that pins it. */
const PROJECT_DIR = join(FIXTURE_DIR, "project");

/** A project with one dependency, which has a peer, and one devDependency. */
const DEV_PEER_DIR = join(FIXTURE_DIR, "project-dev-peer");

type Case = {
	/** Names the snapshot file, so it is stable and readable in a diff. */
	readonly name: string;
	readonly args: ReadonlyArray<string>;
};

/**
 * One way in, which every layout then has to answer for.
 *
 * Each of these decides *which* packages a run holds; a layout decides what
 * they are called and how they are grouped. The two meet — how many archives
 * `--all-versions` produces, and under what names, is a property of both — so
 * the table is their cross product rather than a list of each.
 */
const inputs: ReadonlyArray<Case> = [
	{ name: "unscoped", args: ["react@18.2.0"] },
	{ name: "scoped", args: ["@types/react@18.2.0"] },
	// The scope is dropped from a registry file name and kept in a flat one,
	// which is the only thing standing between these two on disk.
	{ name: "scoped-beside-unscoped", args: ["@types/react@18.2.0", "react@18.2.0"] },
	{ name: "lockfile", args: ["--file", join(PROJECT_DIR, "package.json")] },
	{ name: "platform-linux", args: ["esbuild@0.23.0", "--platform", "linux-x64"] },
	{
		name: "platform-several",
		args: ["esbuild@0.23.0", "--platform", "win32-x64,darwin-arm64"],
	},
	// Two specs, one version: one archive, and the summary says so. Literal
	// repetition and two ranges that converge reach it by different routes.
	{ name: "duplicate-spec", args: ["react@18.2.0", "react@18.2.0"] },
	{ name: "converging-specs", args: ["react@18.2.0", "react@^18.2.0"] },
	{ name: "all-versions", args: ["js-tokens@3.x", "--all-versions"] },
	{ name: "dry-run", args: ["react@18.2.0", "--dry-run"] },
	// The one package here that reaches another through `peerDependencies`.
	{ name: "peer", args: ["use-sync-external-store@1.2.0"] },
	// A lockfile that pins a devDependency as a root and reaches `react` through
	// a peer edge.
	{ name: "lockfile-dev-peer", args: ["--file", join(DEV_PEER_DIR, "package.json")] },
	// The `.npmrc` sends `@types` to a second registry, and `csstype`, which
	// `@types/react` depends on, stays with the default one.
	{
		name: "scoped-registry",
		args: ["@types/react@18.2.0", "--npmrc", join(FIXTURE_DIR, "scoped-registry.npmrc")],
	},
	// Both closures hold `loose-envify` and `js-tokens`, so `per-spec` stages one
	// downloaded file under two roots and each archive has to carry it in full.
	{ name: "shared-dependency", args: ["react@18.2.0", "loose-envify@1.4.0"] },
];

/**
 * What the npm flow produces, held still.
 *
 * Every spec is an exact pin or an exact range and every answer comes from a
 * recorded packument, so a case's output is a function of the code alone.
 */
export const cases: ReadonlyArray<Case> = [
	...inputs.flatMap((input) =>
		Layouts.map((layout) => ({
			name: `${input.name}-${layout}`,
			args: [...input.args, "--layout", layout],
		})),
	),

	// `--json` is a second surface over the same runs, and it carries fields the
	// printed summary does not: the artifact list, the totals, the closure sizes.
	...inputs.map((input) => ({ name: `json-${input.name}`, args: [...input.args, "--json"] })),

	// One `--json` run in a layout whose artifacts are loose files rather than an
	// archive, because that is where the artifact list has a different shape.
	{ name: "json-unscoped-flat", args: ["react@18.2.0", "--layout", "flat", "--json"] },

	// A dev root is recorded as a root like any other, so the run without it is
	// what shows which one the devDependency was.
	{
		name: "json-lockfile-dev-peer-prod",
		args: ["--file", join(DEV_PEER_DIR, "package.json"), "--prod", "--json"],
	},
];
