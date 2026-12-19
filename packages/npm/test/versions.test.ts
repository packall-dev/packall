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

	const mixed = {
		name: "ms",
		distTags: { latest: "2.1.3", gone: "4.0.0-nightly.9", lost: "2.1.9" },
		versions: Object.fromEntries(
			["4.0.0-nightly.2", "2.1.3", "3.0.0-canary.1", "2.1.2", "4.0.0-nightly.1"].map(
				(version) => [version, manifest("ms", version)],
			),
		),
	};
	const STABLE = "Most recent stable versions: 2.1.2, 2.1.3";
	const EVERY =
		"Most recent published versions: 2.1.2, 2.1.3, 3.0.0-canary.1, 4.0.0-nightly.1, 4.0.0-nightly.2";

	it.each([
		["an exact version", { _tag: "Exact", version: "99.0.0" }, false, STABLE],
		["a range", { _tag: "Range", range: "^99" }, false, STABLE],
		["a hyphen range", { _tag: "Range", range: "98.0.0 - 99.0.0" }, false, STABLE],
		["alternatives", { _tag: "Range", range: "99.0.0 || ^98" }, false, STABLE],
		["build metadata", { _tag: "Range", range: ">=99.0.0+build.1-foo" }, false, STABLE],
		["an unknown tag", { _tag: "Tag", tag: "canary" }, false, STABLE],
		["a tag on a missing version", { _tag: "Tag", tag: "lost" }, false, STABLE],
		["a tag on a missing prerelease", { _tag: "Tag", tag: "gone" }, false, EVERY],
		["a hyphen-led prerelease", { _tag: "Exact", version: "99.0.0--beta.1" }, false, EVERY],
		["an exact prerelease", { _tag: "Exact", version: "4.0.0-nightly.9" }, false, EVERY],
		["a prerelease range", { _tag: "Range", range: "^4.0.0-nightly.9" }, false, EVERY],
		["a caret range", { _tag: "Range", range: "^99.0.0" }, false, STABLE],
		["a tilde range", { _tag: "Range", range: "~99.0.0" }, false, STABLE],
		["an upper bound on a major", { _tag: "Range", range: "<1.x" }, false, STABLE],
		["a typed lowest prerelease", { _tag: "Range", range: "<1.0.0-0" }, false, EVERY],
		[
			"a spaced prerelease bound",
			{ _tag: "Range", range: ">= 99.0.0 < 100.0.0-0" },
			false,
			EVERY,
		],
		[
			"a prerelease bound beside a caret",
			{ _tag: "Range", range: "^99||<1.0.0-0" },
			false,
			EVERY,
		],
		["--include-prerelease", { _tag: "Range", range: "^99" }, true, EVERY],
	] as const)("suggests versions that suit %s", (_, selector, includePrerelease, expected) => {
		expect(() => selectVersions(mixed, selector, { ...base, includePrerelease })).toThrow(
			expected,
		);
	});

	it("suggests prereleases for a package with nothing else", () => {
		const versions = { "1.0.0-beta.1": manifest("early", "1.0.0-beta.1") };
		const early = { name: "early", distTags: {}, versions };
		expect(() => selectVersions(early, { _tag: "Exact", version: "1.0.0" }, base)).toThrow(
			"Most recent published versions: 1.0.0-beta.1",
		);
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
