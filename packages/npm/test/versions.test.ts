import { describe, expect, it } from "vitest";

import type { PackageManifest } from "@packall/core";
import { NoMatchingVersionsError, VersionNotFoundError } from "@packall/core";
import { selectVersions } from "../src/versions.js";

describe("selectVersions", () => {
	const packument = {
		name: "react",
		distTags: { latest: "18.2.0", next: "19.0.0-rc.1" },
		versions: {
			"17.0.2": manifest("react", "17.0.2"),
			"18.0.0": manifest("react", "18.0.0"),
			"18.1.0": manifest("react", "18.1.0"),
			"18.2.0": manifest("react", "18.2.0"),
			"19.0.0-rc.1": manifest("react", "19.0.0-rc.1"),
		},
	};

	const base = { all: false, includePrerelease: false };

	it("returns an exact version", () => {
		expect(selectVersions(packument, { _tag: "Exact", version: "18.0.0" }, base)).toEqual([
			"18.0.0",
		]);
	});

	it("resolves a dist-tag", () => {
		expect
			.soft(selectVersions(packument, { _tag: "Tag", tag: "latest" }, base))
			.toEqual(["18.2.0"]);
		expect
			.soft(selectVersions(packument, { _tag: "Tag", tag: "next" }, base))
			.toEqual(["19.0.0-rc.1"]);
	});

	it("picks the best match for a range", () => {
		expect(selectVersions(packument, { _tag: "Range", range: "^18.0.0" }, base)).toEqual([
			"18.2.0",
		]);
	});

	// The headline feature: bundling a whole range in one go.
	it("expands a range to every matching version when asked", () => {
		expect(
			selectVersions(packument, { _tag: "Range", range: "^18.0.0" }, { ...base, all: true }),
		).toEqual(["18.2.0", "18.1.0", "18.0.0"]);
	});

	it("caps expansion at maxVersions, newest first", () => {
		expect(
			selectVersions(
				packument,
				{ _tag: "Range", range: "^18.0.0" },
				{ ...base, all: true, maxVersions: 2 },
			),
		).toEqual(["18.2.0", "18.1.0"]);
	});

	it("excludes prereleases by default and includes them on request", () => {
		expect
			.soft(selectVersions(packument, { _tag: "Range", range: ">=18" }, base))
			.toEqual(["18.2.0"]);
		expect
			.soft(
				selectVersions(
					packument,
					{ _tag: "Range", range: ">=18" },
					{ ...base, includePrerelease: true },
				),
			)
			.toEqual(["19.0.0-rc.1"]);
	});

	it("reports the versions that do exist when one does not", () => {
		const missing = () => selectVersions(packument, { _tag: "Exact", version: "99.0.0" }, base);
		expect.soft(missing).toThrow(VersionNotFoundError);
		expect.soft(missing).toThrow("18.2.0");
	});

	it("fails on an unknown range or tag", () => {
		expect
			.soft(() => selectVersions(packument, { _tag: "Range", range: "^99" }, base))
			.toThrow(NoMatchingVersionsError);
		expect
			.soft(() => selectVersions(packument, { _tag: "Tag", tag: "canary" }, base))
			.toThrow(NoMatchingVersionsError);
	});
});

function manifest(name: string, version: string): PackageManifest {
	return {
		name,
		version,
		edges: [],
		metadata: {},
		dists: [
			{
				tarball: `https://fake.registry.test/${name}/-/${name}-${version}.tgz`,
				filename: `${name}-${version}.tgz`,
				hashes: [],
			},
		],
	};
}
