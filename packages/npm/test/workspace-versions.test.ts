import { readFileSync } from "node:fs";

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { assert, describe, expect } from "vitest";

import type { LockedTree } from "@packall/core";
import {
	defaultResolveOptions,
	isRecord,
	layerRegistries,
	layerSilentProgress,
	lockedKey,
	makeEcosystems,
	Registry,
	resolveLocked,
} from "@packall/core";
import { NpmEcosystem } from "../src/ecosystem.js";
import { parseInputFile } from "../src/input-file.js";
import { parseJsonObject } from "../src/lockfile/json.js";
import { parseLockfile } from "../src/lockfile/parse.js";
import { parsePackument } from "../src/packument.js";
import { defined } from "./defined.js";

const resolveWorkspace = (tree: LockedTree, ecosystem: NpmEcosystem) => {
	const registry = Layer.succeed(Registry)({
		kind: "npm",
		candidates: () => ["https://registry.test/"],
		preflight: Effect.void,
		packument: (name) => {
			const versions: Record<string, unknown> = {};
			for (const pkg of tree.packages.values()) {
				if (pkg.name !== name) continue;
				versions[pkg.version] = {
					dist: { tarball: `https://registry.test/${name}-${pkg.version}.tgz` },
				};
			}
			return Effect.succeed(defined(parsePackument(name, { name, versions })));
		},
		metadata: (manifest) => Effect.succeed({ _tag: "Read", edges: manifest.edges }),
		download: () => Effect.die("unexpected download"),
	});
	return resolveLocked(tree, {
		...defaultResolveOptions,
		ecosystems: makeEcosystems(ecosystem),
	}).pipe(
		Effect.provide(layerRegistries({ [NpmEcosystem.id]: registry })),
		Effect.provide(layerSilentProgress),
	);
};

// npm 11.12.0 and Bun 1.3.9 generated these locks from the same workspace.
describe.each(["package-lock.json", "bun.lock"])("%s workspace versions", (file) => {
	const content = readFileSync(
		new URL(`__fixtures__/workspace-versions/${file}`, import.meta.url),
		"utf8",
	);

	const all = [
		"debug@2.6.9",
		"debug@4.3.4",
		"is-number@6.0.0",
		"is-number@7.0.0",
		"picocolors@1.1.1",
	];
	const roots = (input: string, importer?: string) =>
		parseLockfile(file, input, undefined, { importer })
			.roots.map(({ name, version }) => lockedKey(name, version))
			.toSorted();

	const memberOrders = (project?: Record<string, unknown>) => {
		const lock = parseJsonObject(file, content);
		const field = file === "bun.lock" ? "workspaces" : "packages";
		const projects = lock[field];
		assert(isRecord(projects));
		if (project !== undefined) projects[""] = project;
		const forward = project === undefined ? content : JSON.stringify(lock);
		lock[field] = Object.fromEntries(Object.entries(projects).toReversed());
		return [forward, JSON.stringify(lock)];
	};

	it("keeps each version once in either member order", () => {
		for (const input of memberOrders()) expect(roots(input)).toEqual(all);
	});

	it("retains the first matching block within a single member", () => {
		const pin = { debug: "2.6.9" };
		for (const input of memberOrders({ devDependencies: pin, peerDependencies: pin })) {
			const tree = parseLockfile(file, input, undefined, { importer: "." });
			expect(tree.roots.map((root) => root.label)).toEqual(["dev"]);
		}
	});

	it.effect.each(["devDependencies", "optionalDependencies", "peerDependencies"])(
		"keeps both production closures when the root also lists debug in %s",
		(field) =>
			Effect.gen(function* () {
				const production = new NpmEcosystem({ dev: false, optional: false, peer: false });
				for (const input of memberOrders({ [field]: { debug: "2.6.9" } })) {
					const parsed = parseInputFile(file, input, { includeDev: false });
					expect(parsed.specs.map((spec) => spec.raw).toSorted()).toEqual(all);
					const result = yield* resolveWorkspace(defined(parsed.lockfile), production);
					expect(result.roots.map((root) => root.spec.raw).toSorted()).toEqual(all);
					expect(result.roots.flatMap((root) => root.closure).toSorted()).toEqual([
						"npm:debug@2.6.9",
						"npm:debug@4.3.4",
						"npm:is-number@6.0.0",
						"npm:is-number@7.0.0",
						"npm:ms@2.0.0",
						"npm:ms@2.1.2",
						"npm:picocolors@1.1.1",
					]);
				}
			}),
	);

	it("selects only the member's own roots", () => {
		expect(roots(content, "packages/a")).toEqual([
			"debug@2.6.9",
			"is-number@6.0.0",
			"picocolors@1.1.1",
		]);
		expect(roots(content, "packages/b")).toEqual([
			"debug@4.3.4",
			"is-number@7.0.0",
			"picocolors@1.1.1",
		]);
	});

	it("reports the available members for an unknown importer", () => {
		expect(() => roots(content, "packages/missing")).toThrow(
			/does not cover packages\/missing[\s\S]*packages\/a[\s\S]*packages\/b/,
		);
	});

	it("keeps the transitive dependency pinned for each debug version", () => {
		const tree = parseLockfile(file, content);
		expect(tree.incomplete).toEqual([]);
		expect(tree.packages.get("debug@2.6.9")?.dependencies).toMatchObject([
			{ name: "ms", version: "2.0.0" },
		]);
		expect(tree.packages.get("debug@4.3.4")?.dependencies).toMatchObject([
			{ name: "ms", version: "2.1.2" },
		]);
	});
});

it.effect("keeps Bun child pins scoped through a shared intermediate version", () =>
	Effect.gen(function* () {
		const wrapper = ["wrapper@1.0.0", "", { dependencies: { adapter: "1.0.0" } }];
		const adapter = ["adapter@1.0.0", "", { dependencies: { shared: "^2.0.0" } }];
		const lock = JSON.stringify({
			lockfileVersion: 1,
			workspaces: {
				"": { name: "root" },
				"packages/a": { name: "first", dependencies: { wrapper: "1.0.0" } },
				"packages/b": { name: "@app/second", dependencies: { wrapper: "1.0.0" } },
			},
			packages: {
				first: ["first@workspace:packages/a"],
				"first/wrapper": wrapper,
				"first/adapter": adapter,
				"first/shared": ["shared@2.0.0", "", {}],
				"@app/second": ["@app/second@workspace:packages/b"],
				"@app/second/wrapper": wrapper,
				"@app/second/adapter": adapter,
				"@app/second/shared": ["shared@2.1.2", "", {}],
			},
		});
		for (const [importer, pins] of [
			["packages/a", ["shared@2.0.0"]],
			["packages/b", ["shared@2.1.2"]],
			[undefined, ["shared@2.0.0", "shared@2.1.2"]],
		] as const) {
			const tree = parseLockfile("bun.lock", lock, "bun", { importer });
			const result = yield* resolveWorkspace(tree, new NpmEcosystem());
			const expected = ["adapter@1.0.0", ...pins, "wrapper@1.0.0"];
			expect(
				result.packages.map((pkg) => lockedKey(pkg.name, pkg.version)).toSorted(),
			).toEqual(expected);
			expect(result.roots.map((root) => root.closure.toSorted())).toEqual([
				expected.map((pin) => `npm:${pin}`),
			]);
		}
	}),
);
