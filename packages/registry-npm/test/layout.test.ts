import { describe, expect, it } from "vitest";

import { NpmEcosystem } from "../src/ecosystem.js";
import { fileSafeName, flatName, packagePath, splitName, tarballFileName } from "../src/layout.js";
import type { NpmDist } from "../src/packument.js";

const npm = new NpmEcosystem();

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
		expect.soft(tarballFileName("@scope/pkg", "1.0.0")).toBe("pkg-1.0.0.tgz");
		expect.soft(tarballFileName("pkg", "1.0.0")).toBe("pkg-1.0.0.tgz");
	});
});

describe("file-safe names", () => {
	it("keeps the scope, and loses only the separator", () => {
		expect.soft(flatName("@babel/core", "7.24.0")).toBe("@babel-core@7.24.0.tgz");
		expect.soft(flatName("lodash", "4.17.21")).toBe("lodash@4.17.21.tgz");
	});

	it("produces no path separators", () => {
		expect(flatName("@scope/pkg", "1.0.0")).not.toContain("/");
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
		expect
			.soft(flatName("@something/somewhat", "1.0.0"))
			.not.toBe(flatName("something-somewhat", "1.0.0"));
		expect.soft(flatName("@babel/core", "7.0.0")).not.toBe(flatName("babel-core", "7.0.0"));
	});

	it.each([
		["@babel/core", "7.24.0", "@babel-core@7.24.0"],
		["lodash", "4.17.21", "lodash@4.17.21"],
	])("names %s@%s for an archive with no extension", (name, version, expected) => {
		expect.soft(fileSafeName(name, version)).toBe(expected);
		expect.soft(npm.fileSafeName(name, version)).toBe(expected);
		expect.soft(flatName(name, version)).toBe(`${expected}.tgz`);
	});
});

/** A dist under the file name npm serves it as. */
const npmDist = (name: string, version: string): NpmDist => ({
	tarball: `https://registry.example/${packagePath(name, version)}`,
	filename: tarballFileName(name, version),
	hashes: [],
});

describe("NpmEcosystem.treePath", () => {
	it("uses the registry layout", () => {
		expect
			.soft(npm.treePath("@babel/core", npmDist("@babel/core", "7.24.0")))
			.toBe("@babel/core/-/core-7.24.0.tgz");
		expect
			.soft(npm.treePath("lodash", npmDist("lodash", "4.17.21")))
			.toBe("lodash/-/lodash-4.17.21.tgz");
	});

	it("names the file the way the registry served it", () => {
		const dist = { ...npmDist("demo", "1.0.0"), filename: "demo-1.0.0-build.tgz" };
		expect.soft(npm.treePath("demo", dist)).toBe("demo/-/demo-1.0.0-build.tgz");
		expect.soft(npm.flatFileName("demo", "1.0.0")).toBe("demo@1.0.0.tgz");
	});
});

describe("NpmEcosystem.flatFileName", () => {
	it("flattens to a single file name", () => {
		expect.soft(npm.flatFileName("lodash", "4.17.21")).toBe("lodash@4.17.21.tgz");
		expect.soft(npm.flatFileName("@babel/core", "7.24.0")).toBe("@babel-core@7.24.0.tgz");
	});

	it("produces no path separators", () => {
		expect(npm.flatFileName("@scope/pkg", "1.0.0")).not.toContain("/");
	});

	/**
	 * Why flat does not reuse the registry file name: that one drops the scope,
	 * so `@types/node` and `node` would be one file name at one version.
	 * Nothing reads the name on the way back in, so keeping the scope costs
	 * nothing and rules the collision out.
	 */
	it("cannot put a scoped package and an unscoped one at the same flat path", () => {
		expect
			.soft(npm.flatFileName("@types/node", "20.0.0"))
			.not.toBe(npm.flatFileName("node", "20.0.0"));
		// What the registry file name would have produced for both.
		expect.soft(npm.flatFileName("@types/node", "20.0.0")).not.toBe("node-20.0.0.tgz");
	});
});
