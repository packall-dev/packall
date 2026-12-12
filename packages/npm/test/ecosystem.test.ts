import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { Edge, PackageSpec } from "@packall/core";
import {
	dedupeSpecs,
	formatSpec,
	InvalidInputFileError,
	InvalidSpecError,
	makeEcosystems,
	NoMatchingVersionsError,
	parseSpec as parseRouted,
	parseSpecs as parseRoutedSpecs,
	platformTargets,
	splitEcosystemPrefix,
	UnrecognizedInputFileError,
	VersionNotFoundError,
} from "@packall/core";
import { NpmEcosystem, validatePackageName } from "../src/ecosystem.js";
import type { NpmEdgeMetadata } from "../src/enums/edge-kind.js";
import type { LockedRootKind } from "../src/enums/edge-kind.js";
import { DirectOnlyKind, EdgeKind } from "../src/enums/edge-kind.js";
import type { NpmManifest } from "../src/packument.js";
import type { NpmConstraints } from "../src/platform.js";
import { defined } from "./defined.js";

/** A run whose only ecosystem, and so its default, is npm. */
const npmEcosystem = new NpmEcosystem();
const npm = makeEcosystems(npmEcosystem);

const parseSpec = (raw: string): PackageSpec => Result.getOrThrow(parseRouted(raw, npm));

const parseSpecs = (inputs: ReadonlyArray<string>) => parseRoutedSpecs(inputs, npm);

describe("validatePackageName", () => {
	it.each(["lodash", "react-dom", "some.package", "some_thing", "@babel/core", "@scope/a-b.c_d"])(
		"accepts %s",
		(name) => {
			expect(validatePackageName(name)).toBeNull();
		},
	);

	it.each([
		["", "empty"],
		[".hidden", "leading period"],
		["_private", "leading underscore"],
		["UPPER", "capitals"],
		["has space", "whitespace"],
		["a/b", "unscoped slash"],
		["@scope", "missing name"],
		["@/name", "empty scope"],
		["@scope/", "empty name"],
		["@a/b/c", "two slashes"],
	])("rejects %s (%s)", (name) => {
		expect(validatePackageName(name)).not.toBeNull();
	});

	it("rejects names over 214 characters", () => {
		expect(validatePackageName("a".repeat(215))).toMatch(/longer than 214/);
		expect(validatePackageName("a".repeat(214))).toBeNull();
	});
});

describe("parseSpec", () => {
	it("defaults to the latest dist-tag", () => {
		expect(parseSpec("lodash")).toEqual({
			name: "lodash",
			selector: { _tag: "Tag", tag: "latest" },
			raw: "lodash",
		});
	});

	it("recognises an exact version", () => {
		expect(parseSpec("react@18.2.0").selector).toEqual({ _tag: "Exact", version: "18.2.0" });
	});

	it("recognises a range", () => {
		expect(parseSpec("react@^18.0.0").selector).toEqual({ _tag: "Range", range: "^18.0.0" });
	});

	it("recognises a dist-tag", () => {
		expect(parseSpec("typescript@next").selector).toEqual({ _tag: "Tag", tag: "next" });
	});

	// The `@` that starts a scope must not be mistaken for the version separator.
	it("handles scoped names without a version", () => {
		expect(parseSpec("@babel/core")).toEqual({
			name: "@babel/core",
			selector: { _tag: "Tag", tag: "latest" },
			raw: "@babel/core",
		});
	});

	it("handles scoped names with a version", () => {
		const spec = parseSpec("@babel/core@7.24.0");
		expect(spec.name).toBe("@babel/core");
		expect(spec.selector).toEqual({ _tag: "Exact", version: "7.24.0" });
	});

	it("handles scoped names with a range", () => {
		const spec = parseSpec("@babel/core@^7");
		expect(spec.name).toBe("@babel/core");
		expect(spec.selector).toEqual({ _tag: "Range", range: "^7" });
	});

	it("keeps a complex range intact", () => {
		expect(parseSpec("foo@>=1.0.0 <2.0.0").selector).toEqual({
			_tag: "Range",
			range: ">=1.0.0 <2.0.0",
		});
	});

	it("treats an empty selector as latest", () => {
		expect(parseSpec("lodash@").selector).toEqual({ _tag: "Tag", tag: "latest" });
	});

	it("trims surrounding whitespace", () => {
		expect(parseSpec("  lodash@1.0.0  ").name).toBe("lodash");
	});

	it("keeps the input exactly as given in raw", () => {
		expect(npmEcosystem.parseSpec("  react  ")).toEqual({
			_tag: "Parsed",
			spec: { name: "react", selector: { _tag: "Tag", tag: "latest" }, raw: "  react  " },
		});
	});

	it("returns only the reason for an invalid selector", () => {
		expect(npmEcosystem.parseSpec("react@!")).toEqual({
			_tag: "Invalid",
			reason: '"!" is not a valid version, semver range, or dist-tag',
		});
	});

	it.each(["", "   ", "@", "UPPER@1.0.0", "foo@!!!"])("rejects %s", (input) => {
		expect(() => parseSpec(input)).toThrow(InvalidSpecError);
	});
});

describe("parseSpecs", () => {
	// Reporting every typo at once matters when somebody pastes forty lines in.
	it("collects all errors rather than stopping at the first", () => {
		const { specs, errors } = parseSpecs(["lodash", "BAD", "react@18", "also bad"]);
		expect(specs.map((s) => s.name)).toEqual(["lodash", "react"]);
		expect(errors).toHaveLength(2);
		expect(defined(errors[0]).spec).toBe("BAD");
	});
});

describe("formatSpec / dedupeSpecs", () => {
	it("round-trips", () => {
		for (const input of ["lodash@latest", "react@18.2.0", "@babel/core@^7"]) {
			expect(formatSpec(parseSpec(input), npm)).toBe(input);
		}
	});

	it("collapses duplicates, keeping the first", () => {
		const specs = [parseSpec("react@18.2.0"), parseSpec("lodash"), parseSpec("react@18.2.0")];
		expect(dedupeSpecs(specs)).toHaveLength(2);
	});
});

describe("ecosystem prefixes", () => {
	it("routes a known prefix to that ecosystem's parser, without the prefix", () => {
		const spec = parseSpec("npm:@babel/core@^7");
		expect(spec.name).toBe("@babel/core");
		expect(spec.selector).toEqual({ _tag: "Range", range: "^7" });
		expect(spec.raw).toBe("npm:@babel/core@^7");
	});

	// Bare means the default, so naming the default is the same spec.
	it("reads a prefix naming the default ecosystem as no prefix at all", () => {
		const { raw: _prefixed, ...prefixed } = parseSpec("npm:react@19.x");
		const { raw: _bare, ...bare } = parseSpec("react@19.x");
		expect(prefixed).toEqual(bare);
		expect(parseSpec("npm:react").ecosystem).toBeUndefined();
	});

	it("splits on the first colon only", () => {
		expect(splitEcosystemPrefix("npm:a:b", npm)).toEqual({
			ecosystem: npmEcosystem,
			text: "a:b",
		});
	});

	// Dependency protocols, URLs and ids the run does not have are not
	// prefixes. They reach npm's parser whole, as they always have.
	it.each([
		"workspace:*",
		"file:../local",
		"git+https://github.com/a/b.git",
		"https://example.com/x.tgz",
		"pypi:requests",
		"NPM:react",
		":react",
	])("leaves %s to the default ecosystem untouched", (input) => {
		expect(splitEcosystemPrefix(input, npm)).toEqual({ ecosystem: undefined, text: input });
		expect(() => parseSpec(input)).toThrow(InvalidSpecError);
	});

	it("reports an invalid prefixed spec as typed, prefix included", () => {
		const errors = parseSpecs(["npm:BAD", "npm:"]).errors;
		expect(errors.map((error) => error.spec)).toEqual(["npm:BAD", "npm:"]);
		expect(defined(errors[1]).reason).toBe("spec is empty");
	});

	it("dedupes a prefixed spec with its bare form", () => {
		const specs = [parseSpec("npm:react"), parseSpec("react"), parseSpec("react@latest")];
		expect(dedupeSpecs(specs)).toHaveLength(1);
	});

	it("formats a spec in the default ecosystem without a prefix", () => {
		expect(formatSpec(parseSpec("npm:react@18.2.0"), npm)).toBe("react@18.2.0");
	});

	it("reads prefixed and bare specs in one list", () => {
		const { specs } = parseSpecs(["npm:react", "lodash"]);
		expect(specs.map((spec) => spec.name)).toEqual(["react", "lodash"]);
		expect(specs.map((spec) => spec.ecosystem)).toEqual([undefined, undefined]);
	});
});

describe("NpmEcosystem — input files", () => {
	const read = (content: string) => npmEcosystem.readInputFile("test-input", content, {});

	it("declares its lockfiles in the order a directory is searched", () => {
		expect(npmEcosystem.lockfiles).toEqual([
			{ name: "package-lock.json", format: "npm" },
			{ name: "npm-shrinkwrap.json", format: "npm" },
			{ name: "pnpm-lock.yaml", format: "pnpm" },
			{ name: "bun.lock", format: "bun" },
		]);
	});

	it("reads a package.json", () => {
		const result = Result.getOrThrow(read(JSON.stringify({ dependencies: { react: "^18" } })));
		expect.soft(result.kind).toBe("manifest");
		expect.soft(result.specs.map((spec) => spec.raw)).toEqual(["react@^18"]);
	});

	it("leaves out devDependencies when the dev option is off", () => {
		const project = JSON.stringify({
			dependencies: { react: "^18" },
			devDependencies: { vitest: "^3" },
		});
		const specsWith = (ecosystem: NpmEcosystem) =>
			Result.getOrThrow(ecosystem.readInputFile("package.json", project, {})).specs.map(
				(spec) => spec.name,
			);

		expect.soft(specsWith(npmEcosystem)).toEqual(["react", "vitest"]);
		expect.soft(specsWith(new NpmEcosystem({ dev: false }))).toEqual(["react"]);
	});

	it("reads a lockfile before it could read as a package.json", () => {
		const result = Result.getOrThrow(
			read(
				JSON.stringify({
					lockfileVersion: 3,
					packages: {
						"": { dependencies: { react: "^18.0.0" } },
						"node_modules/react": {
							version: "18.2.0",
							resolved: "https://r/react.tgz",
						},
					},
				}),
			),
		);
		expect.soft(result.kind).toBe("lockfile");
		expect.soft(result.lockfile?.format).toBe("npm");
	});

	it.each([
		["react@18.2.0\nlodash", UnrecognizedInputFileError],
		["{ not json", InvalidInputFileError],
		["", InvalidInputFileError],
	])("fails without throwing on %j", (content, expected) => {
		const result = read(content);
		expect(Result.isFailure(result) && result.failure).toBeInstanceOf(expected);
	});
});

const edge = (kind: LockedRootKind, requirement = "1.0.0"): Edge<NpmEdgeMetadata> => ({
	name: "dep",
	requirement,
	optional: kind === EdgeKind.Optional,
	label: kind,
	metadata: { kind },
});

const published = (metadata: NpmConstraints = {}): NpmManifest => ({
	name: "dep",
	version: "1.0.0",
	edges: [],
	metadata,
	dists: [{ tarball: "https://r/dep/-/dep-1.0.0.tgz", filename: "dep-1.0.0.tgz", hashes: [] }],
});

describe("NpmEcosystem — the walk's rules", () => {
	const linux = platformTargets([{ os: "linux", cpu: "x64" }]);

	it.each([
		[EdgeKind.Prod, {}, true],
		[EdgeKind.Optional, {}, true],
		[EdgeKind.Peer, {}, true],
		[EdgeKind.Prod, { optional: false, peer: false }, true],
		[EdgeKind.Optional, { optional: false }, false],
		[EdgeKind.Peer, { optional: false }, true],
		[EdgeKind.Peer, { peer: false }, false],
		[EdgeKind.Optional, { peer: false }, true],
		[DirectOnlyKind.Dev, {}, true],
		[DirectOnlyKind.Dev, { dev: false }, false],
		[EdgeKind.Prod, { dev: false }, true],
	])("answers for a %s edge under %j with %j", (label, options, expected) => {
		expect(new NpmEcosystem(options).followsEdge(edge(label))).toBe(expected);
	});

	it.each([
		[EdgeKind.Optional, { os: ["linux"], cpu: ["x64"] }, true],
		[EdgeKind.Optional, { os: ["darwin"], cpu: ["arm64"] }, false],
		[EdgeKind.Optional, {}, true],
		[EdgeKind.Prod, { os: ["darwin"], cpu: ["arm64"] }, true],
		[EdgeKind.Peer, { os: ["darwin"], cpu: ["arm64"] }, true],
	])("narrows by platform along a %s edge to %j: %j", (label, constraints, expected) => {
		const ecosystem = new NpmEcosystem({ platforms: linux });
		expect(ecosystem.includes(edge(label), published(constraints))).toBe(expected);
	});

	it("reads an edge's kind from its metadata, whatever the label and the flag say", () => {
		const disguised = { ...edge(EdgeKind.Optional), label: "prod", optional: false };
		expect.soft(new NpmEcosystem({ optional: false }).followsEdge(disguised)).toBe(false);
		expect
			.soft(
				new NpmEcosystem({ platforms: linux }).includes(
					disguised,
					published({ os: ["darwin"] }),
				),
			)
			.toBe(false);
	});

	it("keeps every platform by default", () => {
		expect(npmEcosystem.includes(edge(EdgeKind.Optional), published({ os: ["darwin"] }))).toBe(
			true,
		);
	});

	it.each([
		["^1.2.0", { _tag: "Registry", name: "dep", selector: { _tag: "Range", range: "^1.2.0" } }],
		[
			"npm:lodash@^4.0.0",
			{ _tag: "Registry", name: "lodash", selector: { _tag: "Range", range: "^4.0.0" } },
		],
		["workspace:*", { _tag: "Unsupported", reason: "workspace protocol" }],
	])("reads the requirement %s", (requirement, expected) => {
		expect(npmEcosystem.edgeTarget(edge(EdgeKind.Prod, requirement))).toEqual(expected);
	});

	it("selects versions without throwing", () => {
		const packument = {
			name: "dep",
			distTags: { latest: "1.0.0" },
			versions: { "1.0.0": published() },
		};
		const select = (selector: PackageSpec["selector"]) =>
			npmEcosystem.selectVersions(packument, selector, {
				all: false,
				includePrerelease: false,
			});

		expect.soft(select({ _tag: "Range", range: "^1" })).toEqual(Result.succeed(["1.0.0"]));
		const missing = select({ _tag: "Exact", version: "9.0.0" });
		expect
			.soft(Result.isFailure(missing) && missing.failure)
			.toBeInstanceOf(VersionNotFoundError);
		const unmatched = select({ _tag: "Range", range: "^9" });
		expect
			.soft(Result.isFailure(unmatched) && unmatched.failure)
			.toBeInstanceOf(NoMatchingVersionsError);
	});

	it("orders versions as semver does, and text that is not a version as text", () => {
		expect
			.soft(["10.0.0", "9.0.0", "9.0.0-rc.1"].toSorted(npmEcosystem.compareVersions))
			.toEqual(["9.0.0-rc.1", "9.0.0", "10.0.0"]);
		expect.soft(["b", "a"].toSorted(npmEcosystem.compareVersions)).toEqual(["a", "b"]);
	});

	it.each([
		[{ os: ["linux", "!win32", "any"], cpu: ["x64", "arm64"] }, ["linux-x64", "linux-arm64"]],
		[{ os: ["*", " Linux "], cpu: ["!arm64", "any", "X64"], libc: ["musl"] }, ["linux-x64"]],
		[{ os: ["darwin"] }, ["darwin"]],
		[{ cpu: ["x64"] }, []],
		[{}, []],
	])("names the platforms %j is published for", (constraints, expected) => {
		expect(npmEcosystem.platformsOf(published(constraints))).toEqual(expected);
	});

	it("has the id of its instances as a static member", () => {
		expect(NpmEcosystem.id).toBe(npmEcosystem.id);
	});

	it("names no platform when optional dependencies are not followed", () => {
		const required = new NpmEcosystem({ optional: false });
		expect(required.platformsOf(published({ os: ["darwin"] }))).toEqual([]);
	});

	it("writes its options under the keys a bundle manifest has for them", () => {
		expect.soft(npmEcosystem.manifestOptions()).toEqual({
			optionalDependencies: true,
			peerDependencies: true,
			platforms: "all",
		});
		expect
			.soft(new NpmEcosystem({ optional: false, platforms: linux }).manifestOptions())
			.toEqual({
				optionalDependencies: false,
				peerDependencies: true,
				platforms: "linux-x64",
			});
	});

	it.each([
		[
			{ integrity: "sha512-abc sha1-def", shasum: "DEF" },
			{ integrity: "sha512-abc sha1-def", shasum: "DEF" },
		],
		[{ shasum: "def" }, { integrity: undefined, shasum: "def" }],
		[{}, { integrity: undefined, shasum: undefined }],
	])("records %j in a manifest entry as published", (checksums, expected) => {
		const dist = { tarball: "https://r/demo.tgz", filename: "demo-1.0.0.tgz", hashes: [] };
		expect(npmEcosystem.manifestEntry({ ...dist, ...checksums })).toEqual(expected);
	});
});
