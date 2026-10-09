import { describe, expect, it } from "vitest";

import { makeEcosystems } from "../src/ecosystem/ecosystems.js";
import { HashEncoding } from "../src/enums/hash-encoding.js";
import { Layout } from "../src/enums/layout.js";
import {
	bundlePath,
	importGuide,
	perSpecArchiveName,
	singleArchiveName,
	treePath,
} from "../src/layout.js";
import type { PackageDist } from "../src/registry.js";
import { FakeEcosystem } from "./fake-ecosystem.js";

const main = new FakeEcosystem("main");
const shelved = new FakeEcosystem("shelved", { shelf: "shelf" });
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

	it("names a per-spec archive as the root's ecosystem does, under the archive's own extension", () => {
		expect.soft(perSpecArchiveName(inMain, ecosystems)).toBe("@scope-pkg@1.0.0.tgz");
		expect.soft(perSpecArchiveName(inShelved, ecosystems)).toBe("shelf+@scope-pkg@1.0.0.tgz");
	});

	it("throws for a root whose ecosystem the run does not have", () => {
		expect(() => perSpecArchiveName({ ...inMain, ecosystem: "absent" }, ecosystems)).toThrow(
			'no ecosystem "absent" in this run',
		);
	});
});

describe("treePath", () => {
	it("asks the package's ecosystem where the file sits", () => {
		expect.soft(treePath(inMain, dist, ecosystems)).toBe("@scope/pkg/pkg-1.0.0.whl");
		expect.soft(treePath(inShelved, dist, ecosystems)).toBe("shelf/@scope/pkg/pkg-1.0.0.whl");
	});
});

describe("bundlePath", () => {
	it.each([Layout.PerSpec, Layout.Single, Layout.Dir])("is the tree path under %s", (layout) => {
		expect
			.soft(bundlePath(layout, inMain, dist, ecosystems))
			.toBe(treePath(inMain, dist, ecosystems));
		expect
			.soft(bundlePath(layout, inShelved, dist, ecosystems))
			.toBe(treePath(inShelved, dist, ecosystems));
	});

	it("is the name the package's ecosystem gives the file under flat", () => {
		expect.soft(bundlePath(Layout.Flat, inMain, dist, ecosystems)).toBe("@scope-pkg@1.0.0.whl");
		expect
			.soft(bundlePath(Layout.Flat, inShelved, dist, ecosystems))
			.toBe("shelf+@scope-pkg@1.0.0.whl");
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
				"Copy the files across.",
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
			"Copy the files across.",
			"## Importing from shelved",
			"Copy the files across.\n",
		]);
	});
});
