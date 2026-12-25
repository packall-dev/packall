/**
 * The fixtures hold nested duplicates, aliases, workspace links and peer suffixes, where a naive
 * read gives a plausible graph that pins the wrong versions.
 */
import { readFileSync } from "node:fs";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";

import type { LockedTree } from "@packall/core";
import {
	LockfileError,
	defaultResolveOptions,
	layerRegistries,
	layerSilentProgress,
	makeEcosystems,
	Registry,
	resolveLocked,
} from "@packall/core";
import type { NpmEcosystemOptions } from "../src/ecosystem.js";
import { NpmEcosystem } from "../src/ecosystem.js";
import { LockfileFormat } from "../src/enums/lockfile-format.js";
import { parseInputFile } from "../src/input-file.js";
import { detectLockfile } from "../src/lockfile/detect.js";
import { stripJsonc } from "../src/lockfile/json.js";
import { parseLockfile } from "../src/lockfile/parse.js";
import { parsePnpmKey } from "../src/lockfile/pnpm.js";
import { parsePackument } from "../src/packument.js";
import { defined } from "./defined.js";

/** `name@version -> [dep@version, ...]`. */
const graph = (tree: LockedTree): Record<string, Array<string>> => {
	const out: Record<string, Array<string>> = {};
	for (const [key, pkg] of tree.packages) {
		out[key] = pkg.dependencies.map((edge) => `${edge.name}@${edge.version}`).toSorted();
	}
	return out;
};

const roots = (tree: LockedTree): Array<string> =>
	tree.roots.map((root) => `${root.label}:${root.name}@${root.version}`).toSorted();

/* -------------------------------------------------------------------------- */
/* npm                                                                        */
/* -------------------------------------------------------------------------- */

// Two copies of `shared`: hoisted at 1.0.0, and nested under alpha at 1.5.0. alpha's `^1.0.0`
// matches both, and only the nesting says which one npm installed.
const npmLock = JSON.stringify({
	name: "app",
	lockfileVersion: 3,
	packages: {
		"": {
			name: "app",
			dependencies: { alpha: "^1.0.0", shared: "^1.0.0" },
			devDependencies: { tool: "^2.0.0" },
		},
		"node_modules/alpha": {
			version: "1.2.3",
			resolved: "https://registry.npmjs.org/alpha/-/alpha-1.2.3.tgz",
			integrity: "sha512-aaa",
			dependencies: { shared: "^1.0.0" },
		},
		"node_modules/alpha/node_modules/shared": {
			version: "1.5.0",
			resolved: "https://registry.npmjs.org/shared/-/shared-1.5.0.tgz",
			integrity: "sha512-bbb",
		},
		"node_modules/shared": {
			version: "1.0.0",
			resolved: "https://registry.npmjs.org/shared/-/shared-1.0.0.tgz",
			integrity: "sha512-ccc",
		},
		"node_modules/tool": {
			version: "2.0.0",
			resolved: "https://registry.npmjs.org/tool/-/tool-2.0.0.tgz",
			integrity: "sha512-ddd",
			dev: true,
		},
	},
});

describe("parseLockfile — npm", () => {
	const tree = parseLockfile("package-lock.json", npmLock);

	it("is detected from its content", () => {
		expect(detectLockfile(npmLock)).toEqual({ _tag: "Supported", format: "npm" });
	});

	it("pins every version the file records", () => {
		expect([...tree.packages.keys()].toSorted()).toEqual([
			"alpha@1.2.3",
			"shared@1.0.0",
			"shared@1.5.0",
			"tool@2.0.0",
		]);
	});

	it("resolves an edge to the nested copy, not the hoisted one", () => {
		expect(graph(tree)["alpha@1.2.3"]).toEqual(["shared@1.5.0"]);
	});

	it("marks devDependencies so --prod can drop them", () => {
		expect(roots(tree)).toEqual(["dev:tool@2.0.0", "prod:alpha@1.2.3", "prod:shared@1.0.0"]);
	});

	it("reports the lockfile version it read", () => {
		expect(tree.lockfileVersion).toBe("3");
	});

	it("resolves an npm: alias to the real package name", () => {
		const aliased = parseLockfile(
			"package-lock.json",
			JSON.stringify({
				lockfileVersion: 3,
				packages: {
					"": { dependencies: { lodash4: "npm:lodash@^4" } },
					"node_modules/lodash4": {
						name: "lodash",
						version: "4.17.21",
						resolved: "https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz",
					},
				},
			}),
		);
		expect([...aliased.packages.keys()]).toEqual(["lodash@4.17.21"]);
		expect(roots(aliased)).toEqual(["prod:lodash@4.17.21"]);
	});

	it("skips workspace links and git dependencies with a reason", () => {
		const mixed = parseLockfile(
			"package-lock.json",
			JSON.stringify({
				lockfileVersion: 3,
				packages: {
					"": {
						dependencies: {
							ok: "^1.0.0",
							sibling: "workspace:*",
							forked: "git+ssh://x/y",
						},
					},
					"node_modules/ok": { version: "1.0.0", resolved: "https://r/ok.tgz" },
					"node_modules/sibling": { resolved: "packages/sibling", link: true },
					"node_modules/forked": {
						version: "2.0.0",
						resolved: "git+ssh://git@github.com/x/y.git",
					},
				},
			}),
		);
		expect([...mixed.packages.keys()]).toEqual(["ok@1.0.0"]);
		expect(mixed.warnings.join("\n")).toContain("workspace link");
		expect(mixed.warnings.join("\n")).toContain("not a registry tarball");
		expect(mixed.incomplete).toEqual([]);
	});

	it("reads a v1 lockfile's nested tree", () => {
		const v1 = parseLockfile(
			"package-lock.json",
			JSON.stringify({
				lockfileVersion: 1,
				dependencies: {
					alpha: {
						version: "1.2.3",
						resolved: "https://r/alpha.tgz",
						requires: { shared: "^1.0.0" },
						dependencies: {
							shared: { version: "1.5.0", resolved: "https://r/shared-1.5.0.tgz" },
						},
					},
					shared: { version: "1.0.0", resolved: "https://r/shared-1.0.0.tgz" },
				},
			}),
		);
		expect(graph(v1)["alpha@1.2.3"]).toEqual(["shared@1.5.0"]);
	});

	it("records a required edge that resolves to nothing as incomplete", () => {
		const partial = parseLockfile(
			"package-lock.json",
			JSON.stringify({
				lockfileVersion: 3,
				packages: {
					"": { dependencies: { alpha: "^1.0.0" } },
					"node_modules/alpha": {
						version: "1.0.0",
						resolved: "https://r/alpha.tgz",
						dependencies: { vanished: "^1.0.0" },
					},
				},
			}),
		);
		expect(partial.incomplete).toEqual(["vanished (required by alpha@1.0.0)"]);
	});
});

/* -------------------------------------------------------------------------- */
/* pnpm                                                                       */
/* -------------------------------------------------------------------------- */

const pnpmLock = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

importers:

  .:
    dependencies:
      alpha:
        specifier: ^1.0.0
        version: 1.2.3
      react-dom:
        specifier: ^18.0.0
        version: 18.3.1(react@18.3.1)
    devDependencies:
      tool:
        specifier: ^2.0.0
        version: 2.0.0

packages:

  alpha@1.2.3:
    resolution: {integrity: sha512-aaa}

  react@18.3.1:
    resolution: {integrity: sha512-bbb}

  react-dom@18.3.1:
    resolution: {integrity: sha512-ccc}
    peerDependencies:
      react: ^18.3.1

  shared@1.5.0:
    resolution: {integrity: sha512-ddd}

  tool@2.0.0:
    resolution: {integrity: sha512-eee}

snapshots:

  alpha@1.2.3:
    dependencies:
      shared: 1.5.0

  react@18.3.1: {}

  react-dom@18.3.1(react@18.3.1):
    dependencies:
      react: 18.3.1

  shared@1.5.0: {}

  tool@2.0.0: {}
`;

const resolvePnpm = (
	selected: LockedTree,
	lookups: string[] = [],
	declared?: readonly string[],
	options: Partial<NpmEcosystemOptions> = {},
) => {
	const versions = [...selected.packages.values()].map((pkg) => pkg.version);
	const registry = Layer.succeed(Registry)({
		kind: "npm",
		candidates: () => ["https://registry.test/"],
		preflight: Effect.void,
		packument: (name) => {
			lookups.push(name);
			const dist = (version: string) => ({
				tarball: `https://registry.test/${name}-${version}.tgz`,
			});
			return Effect.succeed(
				defined(
					parsePackument(name, {
						name,
						versions: Object.fromEntries(
							versions.map((version) => [version, { dist: dist(version) }]),
						),
					}),
				),
			);
		},
		metadata: (manifest) => Effect.succeed({ _tag: "Read", edges: manifest.edges }),
		download: () => Effect.die("unexpected download"),
	});
	return Effect.runPromise(
		resolveLocked(selected, {
			...defaultResolveOptions,
			declared,
			resolvesFresh: false,
			ecosystems: makeEcosystems(new NpmEcosystem({ dev: false, ...options })),
		}).pipe(
			Effect.provide(layerRegistries({ [NpmEcosystem.id]: registry })),
			Effect.provide(layerSilentProgress),
		),
	);
};

const partialPnpm = (field: string, snapshot: string, importer = "app") =>
	parseLockfile(
		"pnpm-lock.yaml",
		`lockfileVersion: '9.0'
importers:
  app:
    dependencies: {wrapper: 1.0.0}
    devDependencies: {tool: 1.0.0(host@1.0.0)}
  other:
    dependencies: {adapter: 1.0.0(host@2.0.0)}
snapshots:
  wrapper@1.0.0:
    ${field}: {adapter: 1.0.0(host@1.0.0)}
  adapter@1.0.0(host@2.0.0):
    dependencies: {host: 2.0.0}
  host@2.0.0: {}
  ${snapshot}
`,
		"pnpm",
		{ importer },
	);

describe("parseLockfile — pnpm", () => {
	const tree = parseLockfile("pnpm-lock.yaml", pnpmLock);

	it("is detected from its content", () => {
		expect(detectLockfile(pnpmLock)).toEqual({ _tag: "Supported", format: "pnpm" });
	});

	it("pins every version in the snapshots", () => {
		expect([...tree.packages.keys()].toSorted()).toEqual([
			"alpha@1.2.3",
			"react-dom@18.3.1",
			"react@18.3.1",
			"shared@1.5.0",
			"tool@2.0.0",
		]);
	});

	it("follows snapshot edges to exact versions", () => {
		expect(graph(tree)["alpha@1.2.3"]).toEqual(["shared@1.5.0"]);
	});

	// The published tarball is the same whichever peers it was resolved against.
	it("strips the peer-resolution suffix from keys and references", () => {
		expect(graph(tree)["react-dom@18.3.1"]).toEqual(["react@18.3.1"]);
		expect(roots(tree)).toContain("prod:react-dom@18.3.1");
	});

	it("marks devDependencies", () => {
		expect(roots(tree)).toContain("dev:tool@2.0.0");
	});

	it.each(["", "snapshots: null", "snapshots: []"])(
		"rejects v9 metadata without a valid snapshot map (%s)",
		async (section) => {
			const lock = parseLockfile(
				"pnpm-lock.yaml",
				`lockfileVersion: '9.0'
importers:
  .:
    dependencies: {wrapper: 1.0.0}
packages:
  wrapper@1.0.0: {}
  child@1.0.0: {}
${section}
`,
			);
			const lookups: string[] = [];
			await expect(resolvePnpm(lock, lookups)).rejects.toMatchObject({
				_tag: "LockfileIncompleteError",
				missing: ["wrapper@1.0.0"],
			});
			expect(lookups).toEqual([]);
		},
	);

	it.each(["", "adapter@1.0.0(host@1.0.0): null"])(
		"rejects a missing or malformed required snapshot despite a sibling (%s)",
		async (snapshot) => {
			await expect(resolvePnpm(partialPnpm("dependencies", snapshot))).rejects.toMatchObject({
				_tag: "LockfileIncompleteError",
				missing: ["adapter@1.0.0(host@1.0.0)"],
			});
		},
	);

	it("accepts an empty snapshot and ignores filtered dev roots", async () => {
		const result = await resolvePnpm(
			partialPnpm("dependencies", "adapter@1.0.0(host@1.0.0): {}"),
		);
		expect(result.packages.map((pkg) => pkg.name).toSorted()).toEqual(["adapter", "wrapper"]);
	});

	it.each(["", "adapter@1.0.0(host@1.0.0): null"])(
		"ignores invalid snapshots outside the selected importer (%s)",
		async (snapshot) => {
			const result = await resolvePnpm(partialPnpm("dependencies", snapshot, "other"));
			expect(result.packages.map((pkg) => pkg.name).toSorted()).toEqual(["adapter", "host"]);
		},
	);

	it.each(["", "adapter@1.0.0(host@1.0.0): null"])(
		"allows an invalid optional snapshot without walking its sibling (%s)",
		async (snapshot) => {
			const lookups: string[] = [];
			const result = await resolvePnpm(
				partialPnpm("optionalDependencies", snapshot),
				lookups,
			);
			expect(lookups).toEqual(["wrapper"]);
			expect(result.packages.map((pkg) => pkg.name)).toEqual(["wrapper"]);
		},
	);

	const optionalAddon = parseLockfile(
		"pnpm-lock.yaml",
		`lockfileVersion: '9.0'
importers:
  .:
    dependencies: {good: 1.0.0}
    optionalDependencies: {addon: 1.0.0}
snapshots:
  good@1.0.0: {}
`,
	);
	it.each([
		{ name: "addon", spec: "1.0.0", optional: true },
		{ name: "addon", spec: "1.0.0", optional: false },
		{ name: "alias", spec: "npm:addon@1.0.0", optional: true },
		{ name: "alias", spec: "npm:addon@1.0.0", optional: false },
	])(
		"only skips a missing optional pin when the manifest overrides $name (optional=$optional)",
		async ({ name, spec, optional }) => {
			const dependencies = { good: "1.0.0", [name]: spec };
			const manifest = parseInputFile("package.json", JSON.stringify({ dependencies }), {
				includeDev: false,
			});
			const lookups: string[] = [];
			await expect(
				resolvePnpm(optionalAddon, lookups, manifest.required, { optional }),
			).rejects.toMatchObject({
				_tag: "LockfileIncompleteError",
				missing: ["addon"],
			});
			expect(lookups).toEqual([]);

			const overlap = parseInputFile(
				"package.json",
				JSON.stringify({
					dependencies,
					optionalDependencies: { [name]: spec },
				}),
				{ includeDev: false },
			);
			expect(overlap.required).toEqual(["good"]);
			const result = await resolvePnpm(optionalAddon, lookups, overlap.required, {
				optional,
			});
			expect(lookups).toEqual(["good"]);
			expect(result.roots.map((root) => root.closure)).toEqual([["npm:good@1.0.0"]]);
		},
	);

	it("keeps a required alias when another key makes its target optional", () => {
		const manifest = parseInputFile(
			"package.json",
			JSON.stringify({
				dependencies: { alias: "npm:addon@1.0.0" },
				optionalDependencies: { addon: "1.0.0" },
			}),
			{ includeDev: false },
		);
		expect(manifest.required).toEqual(["addon"]);
	});

	it("uses only the optional target when an override changes an alias", () => {
		const manifest = parseInputFile(
			"package.json",
			JSON.stringify({
				dependencies: { alias: "npm:old@1.0.0" },
				optionalDependencies: { alias: "npm:addon@1.0.0" },
			}),
			{ includeDev: false },
		);
		expect(manifest.required).toEqual([]);
		expect(manifest.specs.map((spec) => spec.name)).toEqual(["addon"]);
	});

	it("skips missing optional roots and edges even when another root fetches the version", async () => {
		const lock = parseLockfile(
			"pnpm-lock.yaml",
			`lockfileVersion: '9.0'
importers:
  .:
    dependencies: {wrapper: 1.0.0, adapter: 1.0.0(host@2.0.0)}
    optionalDependencies: {alias: adapter@1.0.0(host@1.0.0)}
snapshots:
  wrapper@1.0.0:
    optionalDependencies: {adapter: 1.0.0(host@1.0.0)}
  adapter@1.0.0(host@2.0.0): {}
`,
		);
		const result = await resolvePnpm(lock);
		expect(result.roots.map((root) => root.closure)).toEqual([
			["npm:adapter@1.0.0"],
			["npm:wrapper@1.0.0"],
		]);
	});

	it("expands both snapshots under one root while keeping one copy of the adapter", async () => {
		const lock = parseLockfile(
			"pnpm-lock.yaml",
			`lockfileVersion: '9.0'
importers:
  .:
    dependencies: {wrapper: 1.0.0}
snapshots:
  wrapper@1.0.0:
    dependencies: {first: adapter@1.0.0(host@1.0.0), second: adapter@1.0.0(host@2.0.0)}
  adapter@1.0.0(host@1.0.0):
    dependencies: {host: 1.0.0}
  adapter@1.0.0(host@2.0.0):
    dependencies: {host: 2.0.0}
  host@1.0.0: {}
  host@2.0.0: {}
`,
		);
		const result = await resolvePnpm(lock);
		expect(result.roots.map((root) => root.closure.toSorted())).toEqual([
			["npm:adapter@1.0.0", "npm:host@1.0.0", "npm:host@2.0.0", "npm:wrapper@1.0.0"],
		]);
	});

	it("follows v6 resolved peers and ignores declarations for absent optional peers", async () => {
		const legacy = parseLockfile(
			"pnpm-lock.yaml",
			`lockfileVersion: '6.0'
dependencies:
  adapter: {version: 1.0.0(host@1.0.0)}
packages:
  /adapter@1.0.0(host@1.0.0):
    peerDependencies: {host: 1.0.0, extra: 1.0.0}
    peerDependenciesMeta: {extra: {optional: true}}
    dependencies: {host: 1.0.0(base@1.0.0)}
  /host@1.0.0(base@1.0.0):
    dependencies: {base: 1.0.0}
  /base@1.0.0: {}
`,
		);
		const result = await resolvePnpm(legacy);
		expect(result.packages.map((pkg) => pkg.name).toSorted()).toEqual([
			"adapter",
			"base",
			"host",
		]);
	});

	it.each([
		["apps/app", ["host@1.0.0"]],
		["apps/other", ["host@2.0.0"]],
		[undefined, ["host@1.0.0", "host@2.0.0"]],
	] as const)("follows the peer contexts selected by %s", async (importer, hosts) => {
		const selected = parseLockfile(
			"pnpm-lock.yaml",
			`lockfileVersion: '9.0'
importers:
  apps/app:
    dependencies:
      wrapper: {version: 1.0.0(host@1.0.0)}
  apps/other:
    dependencies:
      wrapper: {version: 1.0.0(host@2.0.0)}
snapshots:
  wrapper@1.0.0(host@1.0.0):
    dependencies: {adapter: 1.0.0(host@1.0.0)}
  wrapper@1.0.0(host@2.0.0):
    dependencies: {adapter: 1.0.0(host@2.0.0)}
  adapter@1.0.0(host@1.0.0):
    dependencies: {host: 1.0.0}
  adapter@1.0.0(host@2.0.0):
    dependencies: {host: 2.0.0}
  host@1.0.0: {}
  host@2.0.0: {}
`,
			"pnpm",
			{ importer },
		);
		const result = await resolvePnpm(selected);
		expect(result.packages.map((pkg) => `${pkg.name}@${pkg.version}`).toSorted()).toEqual([
			"adapter@1.0.0",
			...hosts,
			"wrapper@1.0.0",
		]);
		expect(result.roots.map((root) => root.closure.toSorted())).toEqual(
			hosts.map((host) => ["npm:adapter@1.0.0", `npm:${host}`, "npm:wrapper@1.0.0"]),
		);
	});

	it("reads the v6 layout, where edges live in packages", () => {
		const v6 = parseLockfile(
			"pnpm-lock.yaml",
			`lockfileVersion: '6.0'

dependencies:
  alpha:
    specifier: ^1.0.0
    version: 1.2.3

packages:

  /alpha@1.2.3:
    resolution: {integrity: sha512-aaa}
    dependencies:
      shared: 1.5.0

  /shared@1.5.0:
    resolution: {integrity: sha512-bbb}
`,
		);
		expect(graph(v6)["alpha@1.2.3"]).toEqual(["shared@1.5.0"]);
		expect(roots(v6)).toEqual(["prod:alpha@1.2.3"]);
	});

	it("skips entries that are not registry packages", () => {
		const linked = parseLockfile(
			"pnpm-lock.yaml",
			`lockfileVersion: '9.0'

importers:
  .:
    dependencies:
      ok:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  ok@1.0.0:
    resolution: {integrity: sha512-aaa}

snapshots:

  ok@1.0.0: {}

  sibling@file:../sibling: {}
`,
		);
		expect([...linked.packages.keys()]).toEqual(["ok@1.0.0"]);
		expect(linked.warnings.join("\n")).toContain("local file path");
	});

	it("rejects YAML it cannot parse", () => {
		expect(() =>
			parseLockfile("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\tbad: [", "pnpm"),
		).toThrow(LockfileError);
	});
});

/**
 * Written by pnpm 12.18.0 for a workspace whose root sets `packageManager` and
 * `configDependencies`. Its root depends on is-odd, and its members on different versions of debug.
 */
const pnpm12Lock = readFileSync(
	new URL("__fixtures__/pnpm-12-workspace/pnpm-lock.yaml", import.meta.url),
	"utf8",
);

const documents = (...parts: ReadonlyArray<string>) => parts.map((part) => `---\n${part}`).join("");

describe("parseLockfile — pnpm with a document of its own", () => {
	const [, manager = "", project = ""] = pnpm12Lock.split(/^---\n/m);

	// pnpm omits the other field when a project sets only `configDependencies`.
	const configOnly = manager.replace(/^    packageManagerDependencies:\n(?: {6}.*\n)+/m, "");

	it("finds the fixture's two documents", () => {
		expect.soft(manager).toContain("packageManagerDependencies:");
		expect.soft(manager).toContain("escape-string-regexp@4.0.0:");
		expect.soft(project).toContain("debug@4.3.4:");
		expect.soft(configOnly).toContain("configDependencies:");
		expect.soft(configOnly).not.toContain("packageManagerDependencies:");
	});

	it.each([
		["detected", undefined],
		["named", LockfileFormat.Pnpm],
	])("reads only the project's document when the format is %s", (_, format) => {
		const tree = parseLockfile("pnpm-lock.yaml", pnpm12Lock, format);

		expect.soft(tree.format).toBe("pnpm");
		expect.soft(tree.lockfileVersion).toBe("9.0");
		expect.soft(graph(tree)).toEqual({
			"debug@2.6.9": ["ms@2.0.0"],
			"debug@4.3.4": ["ms@2.1.2"],
			"is-number@6.0.0": [],
			"is-odd@3.0.1": ["is-number@6.0.0"],
			"ms@2.0.0": [],
			"ms@2.1.2": [],
		});
		expect
			.soft(roots(tree))
			.toEqual(["dev:is-odd@3.0.1", "prod:debug@2.6.9", "prod:debug@4.3.4"]);
		expect.soft(tree.incomplete).toEqual([]);
	});

	it.each([
		[".", ["dev:is-odd@3.0.1"]],
		["packages/core", ["prod:debug@4.3.4"]],
		["packages/web", ["prod:debug@2.6.9"]],
	])("selects the workspace member %s", (importer, expected) => {
		const options = { importer };
		expect
			.soft(roots(parseLockfile("pnpm-lock.yaml", pnpm12Lock, undefined, options)))
			.toEqual(expected);
		expect
			.soft(roots(parseLockfile("pnpm-lock.yaml", pnpm12Lock, "pnpm", options)))
			.toEqual(expected);
	});

	it("names the project's members when asked for one it does not have", () => {
		expect(() =>
			parseLockfile("pnpm-lock.yaml", pnpm12Lock, "pnpm", { importer: "packages/mobile" }),
		).toThrow(/does not cover packages\/mobile[\s\S]*packages\/web/);
	});

	it("reads it as a --file input", () => {
		const parsed = parseInputFile("pnpm-lock.yaml", pnpm12Lock, { includeDev: false });
		expect(parsed.specs.map((spec) => spec.raw).toSorted()).toEqual([
			"debug@2.6.9",
			"debug@4.3.4",
		]);
	});

	it.each([
		["one document", project],
		["one document with a start marker", documents(project)],
		["a pair that pins only configDependencies for pnpm", documents(configOnly, project)],
		["CRLF line endings", pnpm12Lock.replaceAll("\n", "\r\n")],
		["a byte order mark", `\uFEFF${pnpm12Lock}`],
	])("reads the same project from %s", (_, content) => {
		const tree = parseLockfile("pnpm-lock.yaml", content);
		const expected = parseLockfile("pnpm-lock.yaml", pnpm12Lock);
		expect.soft(graph(tree)).toEqual(graph(expected));
		expect.soft(roots(tree)).toEqual(roots(expected));
	});

	const mixedRoot = manager.replace(
		"    configDependencies:",
		"    dependencies:\n      debug: 4.3.4\n    configDependencies:",
	);
	const mixedMember = manager.replace(
		"importers:\n",
		"importers:\n\n  packages/core:\n    dependencies:\n      debug: 4.3.4\n",
	);

	it.each([
		["the root", mixedRoot],
		["a member", mixedMember],
	])("keeps reading one document that also lists project dependencies for %s", (_, content) => {
		expect(roots(parseLockfile("pnpm-lock.yaml", content))).toEqual(["prod:debug@4.3.4"]);
	});

	it.each([
		["only pnpm's document", documents(manager), /pins only pnpm's own dependencies/],
		["an empty project document", documents(manager, ""), /pins only pnpm's own dependencies/],
		["two project documents", documents(project, project), /holds 2 YAML documents/],
		["two of pnpm's documents", documents(manager, manager), /holds 2 YAML documents/],
		["the project's document first", documents(project, manager), /holds 2 YAML documents/],
		["a third document", documents(manager, project, project), /holds 3 YAML documents/],
		[
			"an empty document between them",
			documents(manager, "", project),
			/holds 3 YAML documents/,
		],
		["root dependencies in both", documents(mixedRoot, project), /holds 2 YAML documents/],
		["member dependencies in both", documents(mixedMember, project), /holds 2 YAML documents/],
		[
			"pnpm's fields in both, at the root",
			documents(manager, mixedRoot),
			/holds 2 YAML documents/,
		],
		[
			"pnpm's fields in both, beside a member",
			documents(manager, mixedMember),
			/holds 2 YAML documents/,
		],
		["a project that is not a mapping", documents(manager, "[]\n"), /not a mapping/],
		[
			"broken YAML in pnpm's document",
			documents(`${manager}bad: [\n`, project),
			/not valid YAML/,
		],
		["broken YAML in the project", documents(manager, `${project}bad: [\n`), /not valid YAML/],
	])("rejects %s", (_, content, message) => {
		const parse = () => parseLockfile("pnpm-lock.yaml", content);
		expect.soft(parse).toThrow(LockfileError);
		expect.soft(parse).toThrow(message);
	});
});

/** Written by pnpm 12.18.0 and npm 11.12.0 for a workspace of the `members` below. */
const overlapLock = (name: "pnpm-lock.yaml" | "package-lock.json") =>
	readFileSync(new URL(`__fixtures__/overlapping-dependencies/${name}`, import.meta.url), "utf8");

describe("a name in more than one dependency block", () => {
	const members = {
		direct: {
			devDependencies: { "is-number": "6.0.0" },
			optionalDependencies: { "is-number": "7.0.0" },
		},
		alias: {
			devDependencies: { alias: "npm:escape-string-regexp@4.0.0" },
			optionalDependencies: { alias: "npm:ms@2.1.3" },
		},
		equal: {
			devDependencies: { "is-number": "7.0.0" },
			optionalDependencies: { "is-number": "7.0.0" },
		},
		prod: {
			dependencies: { alias: "npm:ms@2.1.3" },
			devDependencies: { alias: "npm:escape-string-regexp@4.0.0" },
		},
		// No registry serves is-number 99, so pnpm wrote no pin for it.
		unpublished: {
			dependencies: { ms: "2.1.3" },
			devDependencies: { "is-number": "6.0.0" },
			optionalDependencies: { "is-number": "99.0.0" },
		},
	};

	const bundled = async (
		file: Parameters<typeof overlapLock>[0],
		importer: keyof typeof members,
		options: { readonly dev: boolean; readonly optional: boolean },
	) => {
		const lock = parseLockfile(file, overlapLock(file), undefined, { importer });
		const manifest = parseInputFile("package.json", JSON.stringify(members[importer]), {
			includeDev: options.dev,
		});
		const { packages } = await resolvePnpm(lock, [], manifest.required, options);
		return packages.map((pkg) => `${pkg.name}@${pkg.version}`).toSorted();
	};

	it.each([
		{ importer: "direct", kept: [], optional: ["is-number@7.0.0"] },
		{ importer: "alias", kept: [], optional: ["ms@2.1.3"] },
		{ importer: "equal", kept: [], optional: ["is-number@7.0.0"] },
		{ importer: "prod", kept: ["ms@2.1.3"], optional: [] },
		{ importer: "unpublished", kept: ["ms@2.1.3"], optional: [] },
	] as const)(
		"bundles what pnpm installs for $importer",
		async ({ importer, kept, optional }) => {
			const withAndWithoutDev = (follow: boolean) =>
				Promise.all(
					[true, false].map((dev) =>
						bundled("pnpm-lock.yaml", importer, { dev, optional: follow }),
					),
				);
			const all = [...kept, ...optional];
			expect.soft(await withAndWithoutDev(true)).toEqual([all, all]);
			expect.soft(await withAndWithoutDev(false)).toEqual([kept, kept]);
		},
	);

	it.each([
		{ importer: "direct", expected: ["is-number@6.0.0"] },
		{ importer: "alias", expected: ["escape-string-regexp@4.0.0"] },
		{ importer: "equal", expected: ["is-number@7.0.0"] },
		{ importer: "unpublished", expected: ["is-number@6.0.0", "ms@2.1.3"] },
	] as const)("bundles the dev entry npm installs for $importer", async (row) => {
		expect(
			await bundled("package-lock.json", row.importer, { dev: true, optional: true }),
		).toEqual(row.expected);
	});
});

describe("parsePnpmKey", () => {
	it.each([
		["@babel/core@7.0.0", "@babel/core", "7.0.0"],
		["/@babel/core@7.0.0", "@babel/core", "7.0.0"],
		["/@babel/core/7.0.0", "@babel/core", "7.0.0"],
		["/react/18.3.1", "react", "18.3.1"],
		["react-dom@18.3.1(react@18.3.1)", "react-dom", "18.3.1"],
	])("reads %s", (key, name, version) => {
		expect(parsePnpmKey(key)).toEqual({ name, version });
	});

	it("returns null for a key that pins no version", () => {
		expect(parsePnpmKey("sibling@file:../sibling")).toBeNull();
	});
});

/* -------------------------------------------------------------------------- */
/* bun                                                                        */
/* -------------------------------------------------------------------------- */

// With the comment and trailing commas bun writes.
const bunLock = `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "app",
      "dependencies": {
        "alpha": "^1.0.0",
        "shared": "^1.0.0",
      },
      "devDependencies": {
        "tool": "^2.0.0",
      },
    },
  },
  // Resolved packages follow.
  "packages": {
    "alpha": ["alpha@1.2.3", "", { "dependencies": { "shared": "^1.0.0" } }, "sha512-aaa"],
    "alpha/shared": ["shared@1.5.0", "", {}, "sha512-bbb"],
    "shared": ["shared@1.0.0", "", {}, "sha512-ccc"],
    "tool": ["tool@2.0.0", "", {}, "sha512-ddd"],
  }
}
`;

describe("parseLockfile — bun", () => {
	const tree = parseLockfile("bun.lock", bunLock);

	it("is detected from its content, comments and all", () => {
		expect(detectLockfile(bunLock)).toEqual({ _tag: "Supported", format: "bun" });
	});

	it("pins every version", () => {
		expect([...tree.packages.keys()].toSorted()).toEqual([
			"alpha@1.2.3",
			"shared@1.0.0",
			"shared@1.5.0",
			"tool@2.0.0",
		]);
	});

	it("resolves an edge to the nested copy", () => {
		expect(graph(tree)["alpha@1.2.3"]).toEqual(["shared@1.5.0"]);
	});

	it("marks devDependencies", () => {
		expect(roots(tree)).toEqual(["dev:tool@2.0.0", "prod:alpha@1.2.3", "prod:shared@1.0.0"]);
	});

	// A scoped name contains the same `/` the nesting uses.
	it("does not mistake a scope for a nesting level", () => {
		const scoped = parseLockfile(
			"bun.lock",
			JSON.stringify({
				lockfileVersion: 1,
				workspaces: { "": { dependencies: { "@scope/pkg": "^1.0.0" } } },
				packages: {
					"@scope/pkg": [
						"@scope/pkg@1.0.0",
						"",
						{ dependencies: { shared: "^1.0.0" } },
						"sha512-a",
					],
					shared: ["shared@1.0.0", "", {}, "sha512-b"],
				},
			}),
		);
		expect(graph(scoped)["@scope/pkg@1.0.0"]).toEqual(["shared@1.0.0"]);
	});

	it("skips workspace members and git dependencies", () => {
		const mixed = parseLockfile(
			"bun.lock",
			JSON.stringify({
				lockfileVersion: 1,
				workspaces: { "": { dependencies: { ok: "^1.0.0" } } },
				packages: {
					ok: ["ok@1.0.0", "", {}, "sha512-a"],
					sibling: ["sibling@workspace:packages/sibling"],
				},
			}),
		);
		expect([...mixed.packages.keys()]).toEqual(["ok@1.0.0"]);
		expect(mixed.warnings.join("\n")).toContain("workspace protocol");
	});

	// bun wrote a binary lockfile by default before 1.2.
	it("names a binary bun.lockb instead of failing obscurely", () => {
		expect(detectLockfile("bun-lockfile-format-v0 binary junk")).toMatchObject({
			_tag: "Unsupported",
			hint: expect.stringContaining("--save-text-lockfile"),
		});
	});
});

/* -------------------------------------------------------------------------- */
/* Workspace scoping                                                          */
/* -------------------------------------------------------------------------- */

// A monorepo's lockfile pins every member, so scoping keeps out the dependencies of the others.
describe("parseLockfile — one workspace member", () => {
	const npmWorkspace = JSON.stringify({
		lockfileVersion: 3,
		packages: {
			"": { name: "monorepo", devDependencies: { linter: "^1.0.0" } },
			"packages/core": { name: "core", dependencies: { alpha: "^1.0.0" } },
			"packages/web": { name: "web", dependencies: { beta: "^1.0.0" } },
			"node_modules/alpha": { version: "1.2.3", resolved: "https://r/a.tgz" },
			"node_modules/beta": { version: "2.0.0", resolved: "https://r/b.tgz" },
			"node_modules/linter": { version: "1.0.0", resolved: "https://r/l.tgz", dev: true },
			"node_modules/core": { resolved: "packages/core", link: true },
			"node_modules/web": { resolved: "packages/web", link: true },
		},
	});

	it("takes only that member's dependencies (npm)", () => {
		const tree = parseLockfile("package-lock.json", npmWorkspace, "npm", {
			importer: "packages/core",
		});
		expect(roots(tree)).toEqual(["prod:alpha@1.2.3"]);
		expect(tree.importer).toBe("packages/core");
	});

	it("takes every member when none is named (npm)", () => {
		const tree = parseLockfile("package-lock.json", npmWorkspace);
		expect(roots(tree)).toEqual(["dev:linter@1.0.0", "prod:alpha@1.2.3", "prod:beta@2.0.0"]);
	});

	it("names the members it does have when asked for one it does not", () => {
		expect(() =>
			parseLockfile("package-lock.json", npmWorkspace, "npm", {
				importer: "packages/mobile",
			}),
		).toThrow(/does not cover packages\/mobile[\s\S]*packages\/web/);
	});

	const pnpmWorkspace = `lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      linter:
        specifier: ^1.0.0
        version: 1.0.0

  packages/core:
    dependencies:
      alpha:
        specifier: ^1.0.0
        version: 1.2.3

  packages/web:
    dependencies:
      beta:
        specifier: ^1.0.0
        version: 2.0.0

packages:

  alpha@1.2.3:
    resolution: {integrity: sha512-a}

  beta@2.0.0:
    resolution: {integrity: sha512-b}

  linter@1.0.0:
    resolution: {integrity: sha512-c}

snapshots:

  alpha@1.2.3: {}

  beta@2.0.0: {}

  linter@1.0.0: {}
`;

	it("takes only that member's dependencies (pnpm)", () => {
		const tree = parseLockfile("pnpm-lock.yaml", pnpmWorkspace, "pnpm", {
			importer: "packages/core",
		});
		expect(roots(tree)).toEqual(["prod:alpha@1.2.3"]);
	});

	it("takes every importer when none is named (pnpm)", () => {
		expect(roots(parseLockfile("pnpm-lock.yaml", pnpmWorkspace))).toEqual([
			"dev:linter@1.0.0",
			"prod:alpha@1.2.3",
			"prod:beta@2.0.0",
		]);
	});

	it("reads the repository root as the . importer", () => {
		const tree = parseLockfile("pnpm-lock.yaml", pnpmWorkspace, "pnpm", { importer: "." });
		expect(roots(tree)).toEqual(["dev:linter@1.0.0"]);
	});

	const bunWorkspace = JSON.stringify({
		lockfileVersion: 1,
		workspaces: {
			"": { name: "monorepo", devDependencies: { linter: "^1.0.0" } },
			"packages/core": { name: "core", dependencies: { alpha: "^1.0.0" } },
			"packages/web": { name: "web", dependencies: { beta: "^1.0.0" } },
		},
		packages: {
			alpha: ["alpha@1.2.3", "", {}, "sha512-a"],
			beta: ["beta@2.0.0", "", {}, "sha512-b"],
			linter: ["linter@1.0.0", "", {}, "sha512-c"],
		},
	});

	it("takes only that member's dependencies (bun)", () => {
		const tree = parseLockfile("bun.lock", bunWorkspace, "bun", { importer: "packages/core" });
		expect(roots(tree)).toEqual(["prod:alpha@1.2.3"]);
	});

	it("takes every workspace when none is named (bun)", () => {
		expect(roots(parseLockfile("bun.lock", bunWorkspace))).toEqual([
			"dev:linter@1.0.0",
			"prod:alpha@1.2.3",
			"prod:beta@2.0.0",
		]);
	});
});

/* -------------------------------------------------------------------------- */
/* Detection and JSONC                                                        */
/* -------------------------------------------------------------------------- */

describe("detectLockfile", () => {
	it("does not mistake a package.json for a lockfile", () => {
		expect(
			detectLockfile(JSON.stringify({ name: "app", dependencies: { react: "^18" } })),
		).toEqual({ _tag: "NotALockfile" });
	});

	// A package.json may carry a workspaces field of its own; only bun's is a
	// map keyed by the empty string.
	it("does not mistake a workspace root package.json for a bun lockfile", () => {
		expect(
			detectLockfile(JSON.stringify({ name: "root", workspaces: ["packages/*"] })),
		).toEqual({ _tag: "NotALockfile" });
	});

	it("does not mistake a spec list for a lockfile", () => {
		expect(detectLockfile("react@18.2.0\nlodash\n")).toEqual({ _tag: "NotALockfile" });
	});

	it("names yarn rather than leaving it to fail as a spec list", () => {
		const detected = detectLockfile('# yarn lockfile v1\n\n\nreact@^18:\n  version "18.3.1"\n');
		expect(detected).toMatchObject({
			_tag: "Unsupported",
			label: expect.stringContaining("yarn"),
		});
	});
});

describe("stripJsonc", () => {
	it("removes line and block comments", () => {
		expect(JSON.parse(stripJsonc('{ /* a */ "x": 1 // b\n }'))).toEqual({ x: 1 });
	});

	it("removes trailing commas in objects and arrays", () => {
		expect(JSON.parse(stripJsonc('{ "x": [1, 2, ], }'))).toEqual({ x: [1, 2] });
	});

	// Tarball URLs hold `//`.
	it("leaves a // inside a string alone", () => {
		expect(JSON.parse(stripJsonc('{ "url": "https://r/x.tgz" }'))).toEqual({
			url: "https://r/x.tgz",
		});
	});

	it("is not fooled by an escaped quote", () => {
		expect(JSON.parse(stripJsonc('{ "x": "a\\"// not a comment" }'))).toEqual({
			x: 'a"// not a comment',
		});
	});
});
