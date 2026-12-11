import { describe, expect, it } from "vitest";

import { makeEcosystems } from "../src/ecosystem/ecosystems.js";
import { HashEncoding } from "../src/enums/hash-encoding.js";
import { Layout } from "../src/enums/layout.js";
import {
	bundlePath,
	importGuide,
	indexFiles,
	nestsByEcosystem,
	perSpecArchiveName,
	singleArchiveName,
	treePath,
} from "../src/layout.js";
import type { PackageDist, PackageManifest } from "../src/registry.js";
import { FakeEcosystem } from "./fake-ecosystem.js";

const main = new FakeEcosystem("main", { indexed: true });
const shelved = new FakeEcosystem("shelved");
const ecosystems = makeEcosystems(main, [shelved]);

const dist: PackageDist = {
	tarball: "https://registry.example/files/abc123",
	filename: "pkg-1.0.0.whl",
	hashes: [{ algorithm: "sha256", digest: "00ff", encoding: HashEncoding.Hex }],
};

const inMain = { ecosystem: "main", name: "@scope/pkg", version: "1.0.0" };
const inShelved = { ecosystem: "shelved", name: "@scope/pkg", version: "1.0.0" };

describe("archive names", () => {
	it("names the single-layout archive", () => {
		expect.soft(singleArchiveName()).toBe("bundle.tgz");
		expect.soft(singleArchiveName("q3-deps")).toBe("q3-deps.tgz");
	});

	it("names a per-spec archive for the root as it prints, with + for the colon after an id", () => {
		expect.soft(perSpecArchiveName(inMain, ecosystems)).toBe("@scope-pkg@1.0.0.tgz");
		expect.soft(perSpecArchiveName(inShelved, ecosystems)).toBe("shelved+@scope-pkg@1.0.0.tgz");
	});

	it("names the default's root with no id, whichever ecosystem is the default", () => {
		const shelvedFirst = makeEcosystems(shelved, [main]);

		expect.soft(perSpecArchiveName(inMain, shelvedFirst)).toBe("main+@scope-pkg@1.0.0.tgz");
		expect.soft(perSpecArchiveName(inShelved, shelvedFirst)).toBe("@scope-pkg@1.0.0.tgz");
	});

	it("throws for a root whose ecosystem the run does not have", () => {
		expect(() => perSpecArchiveName({ ...inMain, ecosystem: "absent" }, ecosystems)).toThrow(
			'no ecosystem "absent" in this run',
		);
	});
});

describe("nestsByEcosystem", () => {
	it.each([
		[[], false],
		[[inMain], false],
		[[inMain, { ...inMain, name: "other" }], false],
		[[inMain, inShelved], true],
	])("for %j is %s", (packages, nests) => {
		expect(nestsByEcosystem(packages)).toBe(nests);
	});
});

describe("treePath", () => {
	it("asks the package's ecosystem where the file sits", () => {
		expect.soft(treePath(inMain, dist, ecosystems)).toBe("@scope/pkg/pkg-1.0.0.whl");
		expect.soft(treePath(inShelved, dist, ecosystems)).toBe("@scope/pkg/pkg-1.0.0.whl");
	});

	it("puts the file under its ecosystem's id in a nested tree", () => {
		expect.soft(treePath(inMain, dist, ecosystems, true)).toBe("main/@scope/pkg/pkg-1.0.0.whl");
		expect
			.soft(treePath(inShelved, dist, ecosystems, true))
			.toBe("shelved/@scope/pkg/pkg-1.0.0.whl");
	});
});

describe("bundlePath", () => {
	it.each([Layout.PerSpec, Layout.Single, Layout.Dir])("is the tree path under %s", (layout) => {
		for (const nested of [false, true]) {
			expect
				.soft(bundlePath(layout, inMain, dist, ecosystems, nested))
				.toBe(treePath(inMain, dist, ecosystems, nested));
			expect
				.soft(bundlePath(layout, inShelved, dist, ecosystems, nested))
				.toBe(treePath(inShelved, dist, ecosystems, nested));
		}
	});

	it("is the name the package's ecosystem gives the file under flat", () => {
		expect.soft(bundlePath(Layout.Flat, inMain, dist, ecosystems)).toBe("@scope-pkg@1.0.0.whl");
		expect
			.soft(bundlePath(Layout.Flat, inShelved, dist, ecosystems))
			.toBe("@scope-pkg@1.0.0.whl");
	});

	it("puts that name under the ecosystem's id under flat, nested", () => {
		expect
			.soft(bundlePath(Layout.Flat, inMain, dist, ecosystems, true))
			.toBe("main/@scope-pkg@1.0.0.whl");
		expect
			.soft(bundlePath(Layout.Flat, inShelved, dist, ecosystems, true))
			.toBe("shelved/@scope-pkg@1.0.0.whl");
	});
});

describe("indexFiles", () => {
	const manifest = (name: string): PackageManifest => ({
		name,
		version: "1.0.0",
		edges: [],
		metadata: undefined,
		dists: [dist],
	});
	const pkg = (ecosystem: string, name: string) => ({ ecosystem, manifest: manifest(name) });

	it("places an ecosystem's index at the root of a tree it has alone", () => {
		expect(indexFiles([pkg("main", "a"), pkg("main", "b")], ecosystems)).toEqual([
			{ path: "index.txt", contents: "a@1.0.0\nb@1.0.0\n" },
		]);
	});

	it("places it under the ecosystem's id, with only its own packages, in a tree with another's", () => {
		expect(indexFiles([pkg("main", "a"), pkg("shelved", "b")], ecosystems)).toEqual([
			{ path: "main/index.txt", contents: "a@1.0.0\n" },
		]);
	});
});

describe("importGuide", () => {
	const stamp = { createdAt: "2026-01-02T03:04:05.000Z", toolVersion: "1.2.3" };

	it("puts its own title and provenance around one ecosystem's section", () => {
		expect(importGuide({ sections: [main.importGuide(Layout.Dir, 2)], ...stamp })).toBe(
			[
				"# Importing this bundle",
				"",
				"2 main package(s), laid out as dir.",
				"",
				"Created 2026-01-02T03:04:05.000Z by packall 1.2.3.",
				"See bundle-manifest.json for the full list with checksums.",
				"",
				"## Importing from main",
				"",
				"Copy ./. across.",
				"",
			].join("\n"),
		);
	});

	it("keeps every section's contents above the provenance and its instructions below", () => {
		const guide = importGuide({
			sections: [main.importGuide(Layout.Flat, 2), shelved.importGuide(Layout.Flat, 1)],
			...stamp,
		});

		expect(guide.split("\n\n")).toEqual([
			"# Importing this bundle",
			"2 main package(s), laid out as flat.",
			"1 shelved package(s), laid out as flat.",
			"Created 2026-01-02T03:04:05.000Z by packall 1.2.3.\n" +
				"See bundle-manifest.json for the full list with checksums.",
			"## Importing from main",
			"Copy ./. across.",
			"## Importing from shelved",
			"Copy ./. across.\n",
		]);
	});

	it("names each placed section's directory, and puts its instructions a level down beneath it", () => {
		const guide = importGuide({
			sections: [
				{ ...main.importGuide(Layout.Dir, 2, "main"), directory: "main" },
				{
					contents: "1 shelved package(s).",
					instructions: "## Importing\n\n    # not a heading\n\n### Checking\n\nLook.",
					directory: "shelved",
				},
			],
			...stamp,
		});

		expect(guide.split("\n\n")).toEqual([
			"# Importing this bundle",
			"`main/`: 2 main package(s), laid out as dir.",
			"`shelved/`: 1 shelved package(s).",
			"Created 2026-01-02T03:04:05.000Z by packall 1.2.3.\n" +
				"See bundle-manifest.json for the full list with checksums.",
			"## main/",
			"### Importing from main",
			"Copy ./main across.",
			"## shelved/",
			"### Importing",
			"    # not a heading",
			"#### Checking",
			"Look.\n",
		]);
	});
});
