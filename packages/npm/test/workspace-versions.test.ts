import { readFileSync } from "node:fs";

import { assert, describe, expect, it } from "vitest";

import { isRecord, lockedKey } from "@packall/core";
import { parseJsonObject } from "../src/lockfile/json.js";
import { parseLockfile } from "../src/lockfile/parse.js";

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

	it("keeps each version once in either member order", () => {
		expect(roots(content)).toEqual(all);
		const lock = parseJsonObject(file, content);
		const field = file === "bun.lock" ? "workspaces" : "packages";
		const projects = lock[field];
		assert(isRecord(projects));
		lock[field] = Object.fromEntries(Object.entries(projects).toReversed());
		expect(roots(JSON.stringify(lock))).toEqual(all);
	});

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

it("finds a Bun transitive dependency hoisted to the member's scope", () => {
	const lock = {
		lockfileVersion: 1,
		workspaces: {
			"": { name: "root", dependencies: { ms: "2.0.0" } },
			"packages/b": { name: "@app/second", dependencies: { debug: "4.3.4" } },
		},
		packages: {
			ms: ["ms@2.0.0", "", {}],
			"@app/second": ["@app/second@workspace:packages/b"],
			"@app/second/debug": ["debug@4.3.4", "", { dependencies: { ms: "2.1.2" } }],
			"@app/second/ms": ["ms@2.1.2", "", {}],
		},
	};
	const tree = parseLockfile("bun.lock", JSON.stringify(lock));
	expect(tree.packages.get("debug@4.3.4")?.dependencies).toMatchObject([
		{ name: "ms", version: "2.1.2" },
	]);
});
