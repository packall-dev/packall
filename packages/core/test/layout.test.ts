import { describe, expect, it } from "vitest";

import { Layout } from "../src/enums/layout.js";
import {
	bundlePath,
	packagePath,
	perSpecArchiveName,
	singleArchiveName,
	splitName,
	tarballFileName,
} from "../src/layout.js";
import type { PackageDist } from "../src/registry.js";

describe("splitName", () => {
	it("splits a scoped name", () => {
		expect(splitName("@babel/core")).toEqual({ scope: "@babel", bare: "core" });
	});

	it("passes an unscoped name through", () => {
		expect(splitName("lodash")).toEqual({ scope: undefined, bare: "lodash" });
	});
});

describe("packagePath", () => {
	// These paths have to match what a registry serves byte for byte, or the
	// resulting tree will not import.
	it("matches the npm registry layout for unscoped packages", () => {
		expect(packagePath("lodash", "4.17.21")).toBe("lodash/-/lodash-4.17.21.tgz");
	});

	// The scope appears in the directory but is dropped from the file name.
	it("matches the npm registry layout for scoped packages", () => {
		expect(packagePath("@babel/core", "7.24.0")).toBe("@babel/core/-/core-7.24.0.tgz");
	});

	it("handles prerelease versions", () => {
		expect(packagePath("react", "19.0.0-rc.1")).toBe("react/-/react-19.0.0-rc.1.tgz");
	});

	it("always uses forward slashes, because tar entries are POSIX", () => {
		expect(packagePath("@a/b", "1.0.0")).not.toContain("\\");
	});
});

describe("tarballFileName", () => {
	it("drops the scope", () => {
		expect(tarballFileName("@scope/pkg", "1.0.0")).toBe("pkg-1.0.0.tgz");
		expect(tarballFileName("pkg", "1.0.0")).toBe("pkg-1.0.0.tgz");
	});
});

describe("archive names", () => {
	it("keeps the scope, and loses only the separator", () => {
		expect(perSpecArchiveName("@babel/core", "7.24.0")).toBe("@babel-core@7.24.0.tgz");
		expect(perSpecArchiveName("lodash", "4.17.21")).toBe("lodash@4.17.21.tgz");
	});

	it("produces no path separators", () => {
		expect(perSpecArchiveName("@scope/pkg", "1.0.0")).not.toContain("/");
	});

	/**
	 * The reason the `@` is kept, and the whole of it.
	 *
	 * Dropped, these two are one file name — different packages, one path, and
	 * the run reports two artifacts for whichever survived. An unscoped npm name
	 * may not begin with `@`, so keeping it rules the collision out by
	 * construction rather than by remembering to check.
	 */
	it("cannot collide a scoped name with the unscoped name that flattening would produce", () => {
		expect(perSpecArchiveName("@something/somewhat", "1.0.0")).not.toBe(
			perSpecArchiveName("something-somewhat", "1.0.0"),
		);
		expect(perSpecArchiveName("@babel/core", "7.0.0")).not.toBe(
			perSpecArchiveName("babel-core", "7.0.0"),
		);
	});

	it("names the single-layout archive", () => {
		expect(singleArchiveName()).toBe("bundle.tgz");
		expect(singleArchiveName("q3-deps")).toBe("q3-deps.tgz");
	});
});

/** A dist under the file name npm serves it as. */
const npmDist = (name: string, version: string): PackageDist => ({
	tarball: `https://registry.example/${packagePath(name, version)}`,
	filename: tarballFileName(name, version),
});

describe("bundlePath", () => {
	it("uses the registry layout for every layout but flat", () => {
		expect(
			bundlePath(Layout.PerSpec, "@babel/core", "7.24.0", npmDist("@babel/core", "7.24.0")),
		).toBe("@babel/core/-/core-7.24.0.tgz");
		expect(bundlePath(Layout.Single, "lodash", "4.17.21", npmDist("lodash", "4.17.21"))).toBe(
			"lodash/-/lodash-4.17.21.tgz",
		);
		expect(bundlePath(Layout.Dir, "lodash", "4.17.21", npmDist("lodash", "4.17.21"))).toBe(
			"lodash/-/lodash-4.17.21.tgz",
		);
	});

	it("names the file in a registry layout the way the registry served it", () => {
		const dist = { ...npmDist("demo", "1.0.0"), filename: "demo-1.0.0-build.tgz" };
		expect(bundlePath(Layout.Dir, "demo", "1.0.0", dist)).toBe("demo/-/demo-1.0.0-build.tgz");
		expect(bundlePath(Layout.Flat, "demo", "1.0.0", dist)).toBe("demo@1.0.0.tgz");
	});

	it("flattens to a single file name under flat", () => {
		expect(bundlePath(Layout.Flat, "lodash", "4.17.21", npmDist("lodash", "4.17.21"))).toBe(
			"lodash@4.17.21.tgz",
		);
		expect(
			bundlePath(Layout.Flat, "@babel/core", "7.24.0", npmDist("@babel/core", "7.24.0")),
		).toBe("@babel-core@7.24.0.tgz");
	});

	it("produces no path separators under flat", () => {
		expect(
			bundlePath(Layout.Flat, "@scope/pkg", "1.0.0", npmDist("@scope/pkg", "1.0.0")),
		).not.toContain("/");
	});

	/**
	 * Why flat does not reuse the registry file name: that one drops the scope,
	 * so `@types/node` and `node` would be one file name at one version.
	 * Nothing reads the name on the way back in, so keeping the scope costs
	 * nothing and rules the collision out.
	 */
	it("cannot put a scoped package and an unscoped one at the same flat path", () => {
		expect(
			bundlePath(Layout.Flat, "@types/node", "20.0.0", npmDist("@types/node", "20.0.0")),
		).not.toBe(bundlePath(Layout.Flat, "node", "20.0.0", npmDist("node", "20.0.0")));
		// What the registry file name would have produced for both.
		expect(
			bundlePath(Layout.Flat, "@types/node", "20.0.0", npmDist("@types/node", "20.0.0")),
		).not.toBe("node-20.0.0.tgz");
	});
});
