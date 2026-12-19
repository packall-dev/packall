import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { Edge, PackageDist, Selector, VersionSelection } from "@packall/core";
import { HashEncoding, Layout, parsePlatformTarget, platformTargets } from "@packall/core";
import { PypiEcosystem } from "../src/ecosystem.js";
import type { PypiEdgeMetadata } from "../src/metadata/core-metadata.js";
import type { PypiManifest, PypiPackument } from "../src/project-page.js";
import { parsePythonTargets, PYTHON_VERSIONS } from "../src/python.js";

const pypi = new PypiEcosystem();

const parse = (text: string) => {
	const parsed = pypi.parseSpec(text);
	if (parsed._tag === "Invalid") throw new Error(parsed.reason);
	return parsed.spec;
};

const wheel: PackageDist = {
	tarball: "https://files.example/requests-2.32.3-py3-none-any.whl",
	filename: "requests-2.32.3-py3-none-any.whl",
	hashes: [{ algorithm: "sha256", digest: "70761cfe", encoding: HashEncoding.Hex }],
};

const sdist: PackageDist = {
	tarball: "https://files.example/requests-2.32.3.tar.gz",
	filename: "requests-2.32.3.tar.gz",
	hashes: [],
};

const manifest = (version: string, yanked = false): PypiManifest => ({
	name: "requests",
	version,
	edges: [],
	metadata: { yanked, spellings: [version], requiresPython: {} },
	dists: [wheel],
});

const packument: PypiPackument = {
	name: "requests",
	distTags: {},
	versions: Object.fromEntries(
		["2.9.0", "2.10.0", "2.32.3"].map((version) => [version, manifest(version)]),
	),
};

/** Versions with a yanked newest release, a prerelease beyond it, and one PEP 440 cannot read. */
const ranged: PypiPackument = {
	name: "idna",
	distTags: {},
	versions: {
		"3.9": manifest("3.9"),
		"3.10": manifest("3.10"),
		"3.11": manifest("3.11", true),
		"4.0rc1": manifest("4.0rc1"),
		"2004d": manifest("2004d"),
	},
};

const one: VersionSelection = { all: false, includePrerelease: false };

const edge = (
	requirement: string,
	metadata: Partial<PypiEdgeMetadata> = {},
): Edge<PypiEdgeMetadata> => ({
	name: "idna",
	requirement,
	optional: false,
	label: "requires",
	metadata: { extras: [], marker: undefined, url: undefined, ...metadata },
});

describe("parseSpec", () => {
	it.each([
		["requests==2.32.3", "requests", "==2.32.3"],
		["  requests == 2.32.3 ", "requests", "==2.32.3"],
		["Foo.Bar_Baz==1.0rc1", "foo-bar-baz", "==1.0rc1"],
		["torch==2.4.0+cpu", "torch", "==2.4.0+cpu"],
		["requests==2.0-RC.1", "requests", "==2.0-RC.1"],
		["requests==2.32.3,", "requests", "==2.32.3"],
	])("reads the pin %j as %s at %s", (text, name, range) => {
		const spec = parse(text);

		expect.soft(spec.name).toBe(name);
		expect.soft(spec.selector).toEqual({ _tag: "Range", range });
		expect.soft(spec.raw).toBe(text);
	});

	it.each([
		["requests>=2.31", ">=2.31"],
		["requests >= 2.31 , < 3 ,", ">=2.31,<3"],
		["requests~=2.32", "~=2.32"],
		["requests===2.32.3", "===2.32.3"],
		["requests===2004d", "===2004d"],
		["requests==2.*", "==2.*"],
		["requests!=2.0", "!=2.0"],
		["requests==2.0,!=2.1", "==2.0,!=2.1"],
		["requests (>=2.0)", ">=2.0"],
		["requests ( >= 2.0 , < 3 , )", ">=2.0,<3"],
	])("reads %j as the range %s", (text, range) => {
		expect(parse(text).selector).toEqual({ _tag: "Range", range });
	});

	it("reads a bare name as the newest release", () => {
		const spec = parse("Requests");

		expect.soft(spec.name).toBe("requests");
		expect.soft(spec.selector).toEqual({ _tag: "Tag", tag: "latest" });
	});

	it.each([
		["requests[socks]==2.32.3", ["socks"], "==2.32.3"],
		[
			"requests [ Socks , use_chardet_on_py3 ] >= 2.31",
			["socks", "use-chardet-on-py3"],
			">=2.31",
		],
		["requests[socks,SOCKS]", ["socks"], undefined],
	])("reads %j with the extras %j", (text, features, range) => {
		const spec = parse(text);

		expect.soft(spec.name).toBe("requests");
		expect.soft(spec.features).toEqual(features);
		expect
			.soft(spec.selector)
			.toEqual(
				range === undefined ? { _tag: "Tag", tag: "latest" } : { _tag: "Range", range },
			);
	});

	it.each([
		['requests==2.32.3; python_version>"3.8"', 'python_version>"3.8"'],
		["requests [socks] ; sys_platform == 'win32' ", "sys_platform == 'win32'"],
		["requests", undefined],
	])("reads %j with the condition %j, its marker as written", (text, condition) => {
		expect(parse(text).condition).toBe(condition);
	});

	it("gives a spec without extras no features", () => {
		expect(parse("requests[]").features).toBeUndefined();
	});

	it.each([
		["", "spec is empty"],
		["==1.0", "it names no project"],
		[
			"requests @ https://example.com/requests.whl",
			"a direct reference, which no index serves; download the file itself",
		],
		["requests@2.32.3", '"@" is not a version pin for PyPI; write requests==2.32.3'],
		[
			"requests[socks]@2.32.3",
			'"@" is not a version pin for PyPI; write requests[socks]==2.32.3',
		],
		[
			"requests@latest",
			'"@" is not a version pin for PyPI; write requests for the newest release, or requests== and a version',
		],
		["requests ==2 32", "not a PEP 508 requirement"],
		["requests[socks", "not a PEP 508 requirement"],
		["requests[socks extra]", "not a PEP 508 requirement"],
		["requests ,", "not a PEP 508 requirement"],
		["requests>=1,,<2", "not a PEP 508 requirement"],
		["requests;", "not a PEP 508 requirement"],
		["requests (>=2.0) <3", "not a PEP 508 requirement"],
		["-requests==1.0", '"-requests" is not a valid project name'],
		["requests.==1.0", '"requests." is not a valid project name'],
		["requests==foo", '"==foo" is not a PEP 440 version specifier'],
		["requests>=two", '">=two" is not a PEP 440 version specifier'],
		["requests 2.0", '"2.0" is not a PEP 440 version specifier'],
		["foo===$(echo)", '"===$(echo)" is not a PEP 440 version specifier'],
		["foo===`echo`", '"===`echo`" is not a PEP 440 version specifier'],
		['foo===a"', '"===a"" is not a PEP 440 version specifier'],
	])("refuses %j: %s", (text, reason) => {
		expect(pypi.parseSpec(text)).toEqual({ _tag: "Invalid", reason });
	});
});

describe("printing", () => {
	it("writes a package and a spec as PEP 508 pins them", () => {
		expect.soft(pypi.formatPackage("requests", "2.32.3")).toBe("requests==2.32.3");
		expect
			.soft(pypi.formatSpec("requests", { _tag: "Exact", version: "2.32.3" }, [], undefined))
			.toBe("requests==2.32.3");
		expect
			.soft(pypi.formatSpec("idna", { _tag: "Range", range: "<4,>=2.5" }, [], undefined))
			.toBe("idna<4,>=2.5");
		expect
			.soft(
				pypi.formatSpec(
					"requests",
					{ _tag: "Range", range: ">=2.31" },
					["socks"],
					undefined,
				),
			)
			.toBe("requests[socks]>=2.31");
		expect
			.soft(
				pypi.formatSpec("requests", { _tag: "Tag", tag: "latest" }, ["a", "b"], undefined),
			)
			.toBe("requests[a,b]");
		expect
			.soft(
				pypi.formatSpec(
					"tomli",
					{ _tag: "Range", range: ">=1.1" },
					[],
					'python_version < "3.11"',
				),
			)
			.toBe('tomli>=1.1; python_version < "3.11"');
		expect
			.soft(pypi.formatSpec("tomli", { _tag: "Tag", tag: "latest" }, ["x"], "extra == ''"))
			.toBe("tomli[x]; extra == ''");
		expect.soft(pypi.fileSafeName("requests", "2.32.3")).toBe("requests==2.32.3");
	});
});

describe("selectVersions", () => {
	it("selects the version an exact pin names", () => {
		const selected = pypi.selectVersions(packument, { _tag: "Exact", version: "2.32.3" }, one);

		expect(Result.getOrThrow(selected)).toEqual(["2.32.3"]);
	});

	it("selects a yanked version an exact pin names", () => {
		const selected = pypi.selectVersions(ranged, { _tag: "Exact", version: "3.11" }, one);

		expect(Result.getOrThrow(selected)).toEqual(["3.11"]);
	});

	it.each(["==3.11", "===3.11", " == 3.11 "])("selects a yanked version %j pins", (range) => {
		const selected = pypi.selectVersions(ranged, { _tag: "Range", range }, one);

		expect(Result.getOrThrow(selected)).toEqual(["3.11"]);
	});

	it.each([
		["<4,>=2.5", one, ["3.10"]],
		["", one, ["3.10"]],
		[">=4.0rc1", one, ["4.0rc1"]],
		[">=3.11,<5", one, ["4.0rc1"]],
		[">=3.9rc1,<5", one, ["4.0rc1"]],
		["!=3.9rc1", one, ["3.10"]],
		["<5", { ...one, includePrerelease: true }, ["4.0rc1"]],
		["<4", { ...one, all: true }, ["3.10", "3.9"]],
		["<4", { ...one, all: true, maxVersions: 1 }, ["3.10"]],
	])(
		"selects for %j, skipping yanked releases and what PEP 440 cannot read",
		(range, selection, versions) => {
			const selected = pypi.selectVersions(ranged, { _tag: "Range", range }, selection);

			expect(Result.getOrThrow(selected)).toEqual(versions);
		},
	);

	it.each(["<3", ">=3.11,<4", "==3.11.*", "==3.11,<4"])(
		"names the versions there are when nothing satisfies %j",
		(range) => {
			const selected = pypi.selectVersions(ranged, { _tag: "Range", range }, one);

			expect(Result.isFailure(selected) && selected.failure).toMatchObject({
				_tag: "NoMatchingVersionsError",
				selector: range,
			});
		},
	);

	it.each([
		["==3.10.0", "3.10"],
		["==3.11.0", "3.11"],
	])("%s takes the listed %s, which PEP 440 calls equal", (range, listed) => {
		const selected = pypi.selectVersions(ranged, { _tag: "Range", range }, one);

		expect(Result.getOrThrow(selected)).toEqual([listed]);
	});

	it.each(["3.10.0", "9.9.9"])("an Exact key is literal, so %s is not listed", (version) => {
		const selected = pypi.selectVersions(ranged, { _tag: "Exact", version }, one);

		expect(Result.isFailure(selected) && selected.failure).toMatchObject({
			_tag: "VersionNotFoundError",
		});
	});

	it.each<[string, Readonly<Record<string, boolean>>, string, string]>([
		["a live release over a yanked local", { "1.0": false, "1.0+cpu": true }, "==1.0", "1.0"],
		["the same, spelled apart", { "1.0": false, "1.0+cpu": true }, "==1.0.0", "1.0"],
		[
			"a live local over a yanked release",
			{ "1.0": true, "1.0+cpu": false },
			"==1.0",
			"1.0+cpu",
		],
		["the same, spelled apart", { "1.0": true, "1.0+cpu": false }, "==1.0.0", "1.0+cpu"],
		[
			"a live local over a newer yanked one",
			{ "1.0+a": false, "1.0+z": true },
			"==1.0",
			"1.0+a",
		],
		["the newest when all are yanked", { "1.0+a": true, "1.0+z": true }, "==1.0", "1.0+z"],
		["the newest of live ones", { "1.0": false, "1.0+cpu": false }, "==1.0", "1.0+cpu"],
		["a local version it names", { "1.0": false, "1.0+cpu": false }, "==1.0+cpu", "1.0+cpu"],
		[">= past a yanked release", { "1.0": true, "1.0+cpu": false }, ">=1.0", "1.0+cpu"],
	])("a pin takes %s: %j, %s", (_label, yanked, range, version) => {
		const versions = Object.fromEntries(
			Object.entries(yanked).map(([key, isYanked]) => [key, manifest(key, isYanked)]),
		);
		const selected = pypi.selectVersions(
			{ name: "foo", distTags: {}, versions },
			{ _tag: "Range", range },
			one,
		);

		expect(Result.getOrThrow(selected)).toEqual([version]);
	});

	it("the walk's Exact key keeps a yanked version with a live local beside it", () => {
		const versions = { "1.0": manifest("1.0", true), "1.0+cpu": manifest("1.0+cpu") };
		const selected = pypi.selectVersions(
			{ name: "foo", distTags: {}, versions },
			{ _tag: "Exact", version: "1.0" },
			one,
		);

		expect(Result.getOrThrow(selected)).toEqual(["1.0"]);
	});

	it.each([
		["requests", "2.32.3", true],
		["Requests", "2.32.3", true],
		["requests==2.32.3", "2.32.3", true],
		["requests==2.32", "2.32.0", true],
		["requests==2.0-RC.1", "2.0rc1", true],
		["requests==2.32", "2.32+cpu", true],
		["requests===2.32.3", "2.32.3", true],
		["requests===2.0-RC.1", "2.0rc1", true],
		["requests===2.32.3.0", "2.32.3", true],
		["requests===2.32.3", "2.32.4", false],
		["requests===2.32", "2.32+cpu", false],
		["requests===LEGACY", "legacy", true],
		["requests==2.32.3", "2.32.4", false],
		["requests>=2", "2.32.3", false],
		["requests==2.*", "2.32.3", false],
	])("%s names version %s of an output: %s", (text, version, named) => {
		const { selector } = parse(text);

		expect(pypi.namesVersion(selector, version)).toBe(named);
	});

	it("=== selects a version PEP 440 cannot read, and no other specifier does", () => {
		const legacy = (range: string) =>
			pypi.selectVersions(ranged, { _tag: "Range", range }, one);

		expect.soft(Result.getOrThrow(legacy("===2004d"))).toEqual(["2004d"]);
		expect.soft(Result.isFailure(legacy("==2004d"))).toBe(true);
	});

	describe("a bare name", () => {
		const latest = { _tag: "Tag", tag: "latest" } as const;
		const only = (...versions: ReadonlyArray<string>): PypiPackument => ({
			name: "idna",
			distTags: {},
			versions: Object.fromEntries(versions.map((version) => [version, manifest(version)])),
		});

		it("takes the newest final release that is not yanked, and never expands", () => {
			expect
				.soft(Result.getOrThrow(pypi.selectVersions(ranged, latest, one)))
				.toEqual(["3.10"]);
			expect
				.soft(Result.getOrThrow(pypi.selectVersions(ranged, latest, { ...one, all: true })))
				.toEqual(["3.10"]);
		});

		it("takes a prerelease only when the selection admits them", () => {
			const prereleases = only("1.0a1");

			expect.soft(Result.isFailure(pypi.selectVersions(prereleases, latest, one))).toBe(true);
			expect
				.soft(
					Result.getOrThrow(
						pypi.selectVersions(prereleases, latest, {
							...one,
							includePrerelease: true,
						}),
					),
				)
				.toEqual(["1.0a1"]);
		});
	});

	it("names the versions there are, in PEP 440's order, with what it cannot read first", () => {
		const selected = pypi.selectVersions(ranged, { _tag: "Range", range: "<1" }, one);

		expect(Result.isFailure(selected) && selected.failure).toMatchObject({
			available: ["2004d", "3.9", "3.10", "3.11", "4.0rc1"],
		});
	});

	const FINALS = "Most recent stable versions: 3.9, 3.10, 3.11";
	const EVERY = "Most recent published versions: 2004d, 3.9, 3.10, 3.11, 4.0rc1";
	it.each([
		["a pin", { _tag: "Range", range: "==99" }, false, FINALS],
		["a range", { _tag: "Range", range: ">=99" }, false, FINALS],
		["a prerelease pin", { _tag: "Range", range: "==4.0rc9" }, false, EVERY],
		["a prerelease's spelling", { _tag: "Range", range: "===4.0rc9" }, false, EVERY],
		["a prerelease key", { _tag: "Exact", version: "4.0rc9" }, false, EVERY],
		["--include-prerelease", { _tag: "Range", range: ">=99" }, true, EVERY],
	] as const)("suggests versions that suit %s", (_, selector, includePrerelease, expected) => {
		const selected = pypi.selectVersions(ranged, selector, { ...one, includePrerelease });

		expect(Result.isFailure(selected) && selected.failure.message).toContain(expected);
	});

	it("suggests prereleases when the only other version is one PEP 440 cannot read", () => {
		const versions = Object.fromEntries(
			Object.entries(ranged.versions).filter(([key]) => key === "2004d" || key === "4.0rc1"),
		);
		const selected = pypi.selectVersions(
			{ ...ranged, versions },
			{ _tag: "Range", range: "==99" },
			one,
		);

		expect(Result.isFailure(selected) && selected.failure.message).toContain(
			"Most recent published versions: 2004d, 4.0rc1",
		);
	});

	it("names the versions there are when the pinned one has no file", () => {
		const selected = pypi.selectVersions(packument, { _tag: "Exact", version: "9.9.9" }, one);

		expect(Result.isFailure(selected) && selected.failure).toMatchObject({
			_tag: "VersionNotFoundError",
			available: ["2.9.0", "2.10.0", "2.32.3"],
		});
	});
});

describe("edges", () => {
	it.each([
		[undefined, [], true, true],
		["python_version < '3.10'", [], true, false],
		["extra == 'socks'", [], false, false],
		["extra == 'socks'", ["socks"], true, true],
		["extra == 'Use_Chardet'", ["use-chardet"], true, true],
		["extra == 'socks'", ["other"], false, false],
		["python_full_version >= '3.8' and extra == \"nox\"", [], false, false],
		["python_full_version >= '3.8' and extra == \"nox\"", ["nox"], true, false],
		["'test' == extra", [], false, false],
		["extra == 'a' or sys_platform == 'win32'", [], true, false],
		["extra == 'a' or sys_platform == 'win32'", ["a"], true, true],
		["platform_machine == 'extra' and extra != 'x'", [], true, false],
		["extra != 'x'", ["x"], true, true],
		["extra == ''", [], true, true],
		['"" == extra', [], true, true],
	])(
		"with the marker %j and the extras %j, is followed: %s, and required: %s",
		(marker, extras, followed, required) => {
			expect.soft(pypi.followsEdge(edge("<4", { marker }), extras, undefined)).toBe(followed);
			expect
				.soft(pypi.requiresEdge(edge("<4", { marker }), extras, undefined))
				.toBe(required);
		},
	);

	it("points a specifier at its project", () => {
		expect(pypi.edgeTarget(edge("<4,>=2.5"))).toEqual({
			_tag: "Registry",
			name: "idna",
			selector: { _tag: "Range", range: "<4,>=2.5" },
		});
	});

	it("asks its project for the extras the dependency names", () => {
		expect(pypi.edgeTarget(edge(">=1.21.1", { extras: ["socks"] }))).toEqual({
			_tag: "Registry",
			name: "idna",
			selector: { _tag: "Range", range: ">=1.21.1" },
			features: ["socks"],
		});
	});

	it.each([
		[edge("https://host/idna.whl", { url: "https://host/idna.whl" }), "a direct reference"],
		[edge(">=two"), "not a PEP 440 version specifier"],
		[edge("==1.0a1.*"), "not a PEP 440 version specifier"],
	])("does not follow %j", (unsupported, reason) => {
		expect(pypi.edgeTarget(unsupported)).toEqual({ _tag: "Unsupported", reason });
	});

	it("reads a version's dependencies from its wheels first", () => {
		const files = pypi.metadataFiles(
			{ ...manifest("2.32.3"), dists: [sdist, wheel] },
			undefined,
		);

		expect(files.map((dist) => dist.filename)).toEqual([wheel.filename, sdist.filename]);
	});
});

describe("files", () => {
	it("keeps the file's own name in flat layout", () => {
		expect(pypi.flatFileName("requests", "2.32.3", wheel)).toBe(wheel.filename);
	});

	it("places a file in its project's directory of the simple/ index, by its normalized name", () => {
		expect(pypi.treePath("Foo.Bar_Baz", wheel)).toBe(`simple/foo-bar-baz/${wheel.filename}`);
	});

	it("writes the index's pages beside the files of a tree", () => {
		expect(pypi.indexFiles([manifest("2.32.3")]).map((file) => file.path)).toEqual([
			"simple/index.html",
			"simple/requests/index.html",
		]);
	});

	it.each([
		[wheel.filename, { hashes: { sha256: "70761cfe" }, tags: ["py3-none-any"] }],
		[
			"six-1.16.0-py2.py3-none-any.whl",
			{ hashes: { sha256: "70761cfe" }, tags: ["py2-none-any", "py3-none-any"] },
		],
		[sdist.filename, { hashes: { sha256: "70761cfe" } }],
	])("records the digests of %s by algorithm, and a wheel's tags", (filename, entry) => {
		expect(pypi.manifestEntry({ ...wheel, filename })).toStrictEqual(entry);
	});

	it.each([
		[Layout.Flat, "pip install --no-index --find-links ./bundle <package>"],
		[
			Layout.Dir,
			"PIP_CONFIG_FILE=/dev/null pip install --isolated --index-url file:///<absolute-path>/bundle/simple/ <package>",
		],
		[
			Layout.Single,
			"PIP_CONFIG_FILE=/dev/null pip install --isolated --index-url file:///<absolute-path>/bundle/simple/ <package>",
		],
		[
			Layout.PerSpec,
			"PIP_CONFIG_FILE=/dev/null pip install --isolated --index-url file:///<absolute-path>/bundle/simple/ <package>",
		],
	])("tells pip how to install %s", (layout, command) => {
		const { instructions } = pypi.importGuide(layout, 1);

		expect(instructions).toContain(command);
	});
});

const targets = (...values: ReadonlyArray<string>) => Result.getOrThrow(parsePythonTargets(values));

describe("environments", () => {
	const interpreters = new PypiEcosystem({ python: targets("3.12", "cp39") });

	/** A version of `numpy` whose one file installs where `requiresPython` says. */
	const fitting = (version: string, requiresPython: string): PypiManifest => ({
		...manifest(version),
		name: "numpy",
		metadata: {
			yanked: false,
			spellings: [version],
			requiresPython: { [wheel.tarball]: requiresPython },
		},
	});
	const numpy: PypiPackument = {
		name: "numpy",
		distTags: {},
		versions: {
			"1.26.4": fitting("1.26.4", ">=3.9"),
			"2.0.2": fitting("2.0.2", ">=3.9"),
			"2.2.6": fitting("2.2.6", ">=3.10"),
		},
	};
	const select = (selector: Selector, environment: string | undefined) =>
		interpreters.selectVersions(numpy, selector, {
			all: false,
			includePrerelease: false,
			environment,
		});

	it("is one for each interpreter, newest first, named for it", () => {
		expect.soft(interpreters.environments()).toEqual(["Python 3.12", "CPython 3.9"]);
		expect
			.soft(pypi.environments())
			.toEqual(PYTHON_VERSIONS.map((version) => `Python ${version}`));
	});

	it("holds one version of each project, and records the interpreters as asked for", () => {
		expect.soft(interpreters.installsOneVersion).toBe(true);
		expect.soft(interpreters.manifestOptions(interpreters.environments())).toEqual({
			python: ["3.12", "cp39"],
			pythonFrom: "--python",
			platforms: "all",
			sdist: true,
		});
	});

	it.each([
		[{ _tag: "Tag", tag: "latest" }, "Python 3.12", "2.2.6"],
		[{ _tag: "Tag", tag: "latest" }, "CPython 3.9", "2.0.2"],
		[{ _tag: "Range", range: ">=1" }, "CPython 3.9", "2.0.2"],
		[{ _tag: "Range", range: "<2" }, "Python 3.12", "1.26.4"],
		[{ _tag: "Exact", version: "2.2.6" }, "CPython 3.9", "2.2.6"],
		[{ _tag: "Tag", tag: "latest" }, undefined, "2.2.6"],
	] as const)(
		"selects for %j in %j only what installs there: %s",
		(selector, environment, version) => {
			expect(select(selector, environment)).toEqual(Result.succeed([version]));
		},
	);

	it("names the environment when what satisfies a specifier installs only elsewhere", () => {
		const failed = select({ _tag: "Range", range: ">=2.1" }, "CPython 3.9");

		expect(Result.isFailure(failed) && failed.failure.message).toBe(
			'No published version of numpy satisfies ">=2.1" for CPython 3.9. Most recent published versions: 1.26.4, 2.0.2, 2.2.6',
		);
	});

	it("names no environment when nothing satisfies a specifier anywhere", () => {
		const failed = select({ _tag: "Range", range: ">=3" }, "CPython 3.9");

		expect(Result.isFailure(failed) && failed.failure).toMatchObject({
			_tag: "NoMatchingVersionsError",
			environment: undefined,
		});
	});

	it("takes a version a file with no or an unreadable requires-python installs on", () => {
		const loose: PypiPackument = {
			...numpy,
			versions: {
				"3.0.0": {
					...fitting("3.0.0", ""),
					metadata: {
						yanked: false,
						spellings: ["3.0.0"],
						requiresPython: {
							[wheel.tarball]: ">=4",
							[sdist.tarball]: "not a specifier",
						},
					},
					dists: [wheel, sdist],
				},
			},
		};
		expect(
			interpreters.selectVersions(
				loose,
				{ _tag: "Tag", tag: "latest" },
				{ all: false, includePrerelease: false, environment: "CPython 3.9" },
			),
		).toEqual(Result.succeed(["3.0.0"]));
	});

	it.each([
		["python_version < '3.10'", "CPython 3.9", true, true],
		["python_version < '3.10'", "Python 3.12", false, false],
		["sys_platform == 'win32'", "Python 3.12", true, false],
		["implementation_name == 'pypy'", "CPython 3.9", false, false],
		["implementation_name == 'pypy'", "Python 3.12", true, false],
		["python_full_version >= '3.9.2'", "CPython 3.9", true, false],
		["python_version >= '3.10' and extra == 'x'", "Python 3.12", false, false],
	])(
		"follows a dependency with the marker %j in %j: %s, and requires it: %s",
		(marker, environment, followed, required) => {
			expect
				.soft(interpreters.followsEdge(edge("<4", { marker }), [], environment))
				.toBe(followed);
			expect
				.soft(interpreters.requiresEdge(edge("<4", { marker }), [], environment))
				.toBe(required);
		},
	);

	it.each([
		["python_version < '3.11'", "CPython 3.9", true],
		["python_version < '3.11'", "Python 3.12", false],
		["sys_platform == 'win32'", "Python 3.12", true],
	])("applies a spec with the marker %j in %j: %s", (marker, environment, holds) => {
		expect(interpreters.conditionHolds(marker, environment)).toBe(holds);
	});
});

describe("sharedVersions", () => {
	const project: PypiPackument = {
		name: "requests",
		distTags: {},
		versions: Object.fromEntries(
			["1.0", "1.5rc1", "2.0"].map((version) => [version, manifest(version)]),
		),
	};
	const shared = (...selectors: ReadonlyArray<Selector>) =>
		pypi.sharedVersions(project, selectors, { all: true, includePrerelease: false });

	it.each([
		[[">=1", "<2"], ["1.0"]],
		[[">1.0", "<2"], ["1.5rc1"]],
		[[">=1", "!=1.0"], ["2.0"]],
		[[">=2.1", "<3"], []],
	])("reads %j as one set, PEP 440's prerelease rule and all: %j", (ranges, versions) => {
		expect(shared(...ranges.map((range): Selector => ({ _tag: "Range", range })))).toEqual(
			versions,
		);
	});

	it.each([
		[">=1", ["2.0"]],
		["<2", []],
	])("keeps an exact version only where %j admits it: %j", (range, versions) => {
		expect(shared({ _tag: "Exact", version: "2.0" }, { _tag: "Range", range })).toEqual(
			versions,
		);
	});
});

/** A file of numpy 2.2.6 under `filename`. */
const numpyFile = (filename: string): PackageDist => ({
	tarball: `https://files.example/${filename}`,
	filename,
	hashes: [],
});

const filenames = (dists: ReadonlyArray<PackageDist>) => dists.map((dist) => dist.filename);

describe("wheel tags and platforms", () => {
	const files = [
		"numpy-2.2.6-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
		"numpy-2.2.6-cp312-cp312-win_amd64.whl",
		"numpy-2.2.6-cp313-cp313-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
		"numpy-2.2.6-pp310-pypy310_pp73-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
		"numpy-2.2.6.tar.gz",
	].map(numpyFile);
	const [linux312, windows312, linux313, pypyLinux, numpySdist] = files;
	/** numpy 2.2.6 with `files`, each needing Python 3.10 or later unless `requires` says otherwise. */
	const numpy = (
		dists: ReadonlyArray<PackageDist> = files,
		requires: Readonly<Record<string, string>> = {},
	): PypiManifest => ({
		name: "numpy",
		version: "2.2.6",
		edges: [],
		metadata: {
			yanked: false,
			spellings: ["2.2.6"],
			requiresPython: Object.fromEntries(
				dists.map((dist) => [dist.tarball, requires[dist.filename] ?? ">=3.10"]),
			),
		},
		dists: [dists[0] ?? wheel, ...dists.slice(1)],
	});
	const targeting = (python: ReadonlyArray<string>, ...platforms: ReadonlyArray<string>) =>
		new PypiEcosystem({
			python: targets(...python),
			platforms: platformTargets(
				platforms.flatMap((value) => parsePlatformTarget(value) ?? []),
				platforms.filter((value) => parsePlatformTarget(value) === null),
			),
		});
	it.each([
		[["3.12"], ["linux-x64"], ["Python 3.12 on linux-x64"], [linux312]],
		[["3.12"], ["win32"], ["Python 3.12 on win32"], [windows312]],
		[
			["3.12", "3.13"],
			["linux-x64"],
			["Python 3.12 on linux-x64", "Python 3.13 on linux-x64"],
			[linux312, linux313],
		],
		[["3.12"], ["linux-x64", "win32"], ["Python 3.12 on win32"], [windows312]],
		// A PyPy wheel does not serve CPython, which the sdist does.
		[["3.10"], ["linux-x64"], ["Python 3.10 on linux-x64"], [pypyLinux, numpySdist]],
		[["cp310"], ["linux-x64"], ["CPython 3.10 on linux-x64"], [numpySdist]],
		[["3.12"], ["linux-arm64"], ["Python 3.12 on linux-arm64"], [numpySdist]],
		[["3.12"], ["manylinux_2_28_x86_64"], ["Python 3.12 on manylinux_2_28_x86_64"], [linux312]],
		// A lockfile's package, resolved for no one environment, installs in each of the run's.
		[["3.12"], ["linux-x64"], [undefined], [linux312]],
		[["3.12", "3.13"], ["linux-x64"], [undefined], [linux312, linux313]],
		[["3.12", "3.14"], ["linux-x64"], [undefined], [linux312, numpySdist]],
	] as const)(
		"for --python %j --platform %j, bundles in %j only the files that install there",
		(python, platforms, environments, kept) => {
			expect(
				filenames(targeting(python, ...platforms).bundledFiles(numpy(), environments)),
			).toEqual(filenames(kept.flatMap((dist) => dist ?? [])));
		},
	);

	it("bundles every file a platform-less, interpreter-less environment takes", () => {
		expect(filenames(pypi.bundledFiles(numpy(), [undefined]))).toEqual(filenames(files));
	});

	it("leaves out a file whose own requires-python refuses every interpreter it was resolved for", () => {
		const strict = numpy(files, { "numpy-2.2.6.tar.gz": ">=3.13" });

		expect(filenames(targeting(["3.12"]).bundledFiles(strict, ["Python 3.12"]))).toEqual(
			filenames([linux312, windows312].flatMap((dist) => dist ?? [])),
		);
	});

	it("bundles a release with no wheel by its first sdist, and no .egg or other file pip does not install", () => {
		const egg = numpyFile("numpy-2.2.6-py3.12.egg");
		const zip = numpyFile("numpy-2.2.6.zip");
		const sdistOnly = numpy([egg, numpySdist, zip].flatMap((dist) => dist ?? []));

		expect(filenames(targeting(["3.12"]).bundledFiles(sdistOnly, ["Python 3.12"]))).toEqual([
			"numpy-2.2.6.tar.gz",
		]);
	});

	describe("without sdists", () => {
		const noSdist = (python: ReadonlyArray<string>, ...platforms: ReadonlyArray<string>) =>
			new PypiEcosystem({
				python: targets(...python),
				platforms: platformTargets(
					platforms.flatMap((value) => parsePlatformTarget(value) ?? []),
				),
				sdist: false,
			});

		it("bundles the same wheels, and fails nothing, where a wheel serves every environment", () => {
			const ecosystem = noSdist(["3.12", "3.13"], "linux-x64");
			const environments = ecosystem.environments();

			expect
				.soft(filenames(ecosystem.bundledFiles(numpy(), environments)))
				.toEqual(filenames([linux312, linux313].flatMap((dist) => dist ?? [])));
			expect.soft(ecosystem.filesMissing(numpy(), environments)).toBeUndefined();
			expect.soft(ecosystem.manifestOptions(environments)).toMatchObject({ sdist: false });
		});

		it("names each environment only the sdist would serve, and the sdist", () => {
			const ecosystem = noSdist(["3.12", "3.14"], "linux-x64");

			expect
				.soft(filenames(ecosystem.bundledFiles(numpy(), [undefined])))
				.toEqual(filenames([linux312].flatMap((dist) => dist ?? [])));
			expect
				.soft(ecosystem.filesMissing(numpy(), [undefined]))
				.toBe(
					"no wheel of it installs on Python 3.14 on linux-x64, and --no-sdist leaves out its sdist numpy-2.2.6.tar.gz, which pip would build there. " +
						"Name the interpreters its wheels serve with --python, or the platforms with --platform, or drop --no-sdist.",
				);
		});

		it("says a release that publishes no wheel cannot be bundled", () => {
			const sdistOnly = numpy([numpySdist].flatMap((dist) => dist ?? []));

			expect.soft(noSdist(["3.12"]).bundledFiles(sdistOnly, ["Python 3.12"])).toEqual([]);
			expect
				.soft(noSdist(["3.12"]).filesMissing(sdistOnly, ["Python 3.12"]))
				.toBe(
					"it publishes no wheel, and --no-sdist leaves out its sdist numpy-2.2.6.tar.gz, which pip would build.",
				);
		});
	});

	describe("an sdist bundled where no wheel installs", () => {
		const ecosystem = targeting(["3.12", "3.14"], "linux-x64");
		const sdistOnly = numpy([numpySdist].flatMap((dist) => dist ?? []));

		it.each([
			["numpy==2.2.6", numpy(), [undefined], ["Python 3.14 on linux-x64"]],
			[
				"a release with no wheel",
				sdistOnly,
				["Python 3.14 on linux-x64", "Python 3.12 on linux-x64"],
				["Python 3.14 on linux-x64", "Python 3.12 on linux-x64"],
			],
		] as const)("is built, for %s, in %j", (_, version, environments, built) => {
			const kept = numpy(ecosystem.bundledFiles(version, environments));

			expect(ecosystem.builtFiles(kept, environments)).toEqual([
				{ dist: numpySdist, environments: built },
			]);
		});

		it("is not built where the bundle holds no sdist", () => {
			const wheelsOnly = numpy([linux312].flatMap((dist) => dist ?? []));

			expect(ecosystem.builtFiles(wheelsOnly, ["Python 3.12 on linux-x64"])).toEqual([]);
		});

		const file = { dist: numpySdist ?? wheel, environments: ["Python 3.14 on linux-x64"] };
		it.each([
			[
				{ _tag: "Read", requirements: ["meson-python>=0.15.0", "Cython>=3.0.6"] },
				'numpy==2.2.6 has no wheel for Python 3.14 on linux-x64, so its sdist numpy-2.2.6.tar.gz is bundled, and pip builds it to install it. The build needs "meson-python>=0.15.0", "Cython>=3.0.6", which packall does not bundle for it.',
			],
			[
				{ _tag: "Read", requirements: [] },
				"numpy==2.2.6 has no wheel for Python 3.14 on linux-x64, so its sdist numpy-2.2.6.tar.gz is bundled, and pip builds it to install it. It declares no build requirements.",
			],
			[
				{ _tag: "Unknown", reason: "its pyproject.toml is not valid TOML" },
				"numpy==2.2.6 has no wheel for Python 3.14 on linux-x64, so its sdist numpy-2.2.6.tar.gz is bundled, and pip builds it to install it. What the build needs, which packall does not bundle for it, could not be read: its pyproject.toml is not valid TOML.",
			],
		] as const)(
			"is warned about with what its build needs, read as %j",
			(requirements, warning) => {
				expect(
					ecosystem.builtFileWarning("numpy==2.2.6", numpy(), file, requirements),
				).toBe(warning);
			},
		);

		it("is warned about for a release with no wheel without naming each environment", () => {
			expect(
				ecosystem.builtFileWarning("numpy==2.2.6", sdistOnly, file, {
					_tag: "Read",
					requirements: ["setuptools>=40.8.0"],
				}),
			).toBe(
				'numpy==2.2.6 has no wheel that installs where it is bundled, so its sdist numpy-2.2.6.tar.gz is bundled, and pip builds it to install it. The build needs "setuptools>=40.8.0", which packall does not bundle for it.',
			);
		});
	});

	it("selects only a version with a file that installs on the platforms the run targets", () => {
		const wheelsOnly: PypiPackument = {
			name: "numpy",
			distTags: {},
			versions: {
				"2.2.6": numpy([linux312, windows312].flatMap((dist) => dist ?? [])),
			},
		};
		const selected = (platform: string) =>
			targeting(["3.12"], platform).selectVersions(
				wheelsOnly,
				{ _tag: "Range", range: ">=2" },
				{ all: false, includePrerelease: false, environment: `Python 3.12 on ${platform}` },
			);

		expect.soft(selected("win32")).toEqual(Result.succeed(["2.2.6"]));
		const refused = selected("darwin-arm64");
		expect
			.soft(Result.isFailure(refused) && refused.failure.message)
			.toBe(
				'No published version of numpy satisfies ">=2" for Python 3.12 on darwin-arm64. Most recent published versions: 2.2.6',
			);
	});

	it("names the platforms a version's wheels are built for", () => {
		expect(pypi.platformsOf(numpy())).toEqual(["linux-x64", "win32-x64"]);
	});

	it.each([
		["numpy-2.2.6-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl", ["linux-x64"]],
		["numpy-2.2.6-cp312-cp312-win_amd64.whl", ["win32-x64"]],
		["numpy-2.2.6-py3-none-any.whl", []],
		["numpy-2.2.6.tar.gz", []],
	])("names the platforms %s is built for", (filename, platforms) => {
		expect(pypi.filePlatforms(numpy(), numpyFile(filename))).toEqual(platforms);
	});

	it("records the platforms in the manifest as npm does", () => {
		const ecosystem = targeting(["3.12"], "linux-x64", "manylinux_2_28_x86_64");

		expect(ecosystem.manifestOptions(ecosystem.environments())).toEqual({
			python: ["3.12"],
			pythonFrom: "--python",
			platforms: "linux-x64,manylinux_2_28_x86_64",
			sdist: true,
		});
	});
	it("is one environment for each interpreter on each platform, in the order given", () => {
		expect(targeting(["3.13", "3.12"], "linux-x64", "win_amd64").environments()).toEqual([
			"Python 3.13 on linux-x64",
			"Python 3.13 on win_amd64",
			"Python 3.12 on linux-x64",
			"Python 3.12 on win_amd64",
		]);
	});

	it("is one environment for each interpreter where no platform is PyPI's", () => {
		expect(targeting(["3.12"], "not-a-wheel-tag").environments()).toEqual(["Python 3.12"]);
	});

	it.each([
		["sys_platform == 'win32'", "win32-x64", true, true],
		["sys_platform == 'win32'", "linux-x64", false, false],
		["platform_system == 'Windows' and os_name == 'nt'", "win_amd64", true, true],
		["platform_machine == 'AMD64'", "win32-x64", true, false],
		["platform_machine == 'arm64'", "darwin-arm64", true, true],
		["platform_machine == 'armv7l'", "linux-arm", true, false],
		["os_name == 'nt'", "linux", false, false],
		["platform_machine == 'aarch64'", "manylinux_2_28_aarch64", true, true],
		["platform_machine == 'x86_64'", "linux", true, false],
		["platform_machine == 'arm64'", "macosx_11_0_universal2", true, false],
		["sys_platform == 'darwin'", "macosx_11_0_universal2", true, true],
		["sys_platform == 'android'", "android-arm64", false, false],
		["sys_platform == 'freebsd'", "freebsd-x64", true, false],
	])(
		"follows a dependency with the marker %j on %s for Python 3.12: %s, and requires it: %s",
		(marker, platform, followed, required) => {
			const ecosystem = targeting(["3.12"], platform);
			const environment = `Python 3.12 on ${platform}`;

			expect
				.soft(ecosystem.followsEdge(edge("<4", { marker }), [], environment))
				.toBe(followed);
			expect
				.soft(ecosystem.requiresEdge(edge("<4", { marker }), [], environment))
				.toBe(required);
		},
	);

	it.each([
		["3.12", "linux"],
		["3.13", "android"],
	])("names Android's sys_platform on Python %s as %s", (python, name) => {
		const ecosystem = targeting([python], "android-arm64");

		expect(
			ecosystem.conditionHolds(
				`sys_platform == '${name}'`,
				`Python ${python} on android-arm64`,
			),
		).toBe(true);
	});

	it.each([
		[[], [linux312, windows312, linux313, pypyLinux, numpySdist]],
		[["Python 3.12 on win32"], [windows312, linux312, linux313, pypyLinux, numpySdist]],
		[["Python 3.13 on linux-x64"], [linux313, linux312, windows312, pypyLinux, numpySdist]],
	] as const)(
		"reads a version's dependencies in %j from the wheels that install there first",
		(environment, order) => {
			const ecosystem = targeting(["3.13", "3.12"], "linux-x64", "win32");

			expect(filenames(ecosystem.metadataFiles(numpy(), environment[0]))).toEqual(
				filenames(order.flatMap((dist) => dist ?? [])),
			);
		},
	);
});

/** What `ecosystem` leaves out of a spec's environments, given what its closure holds in each. */
const leftOut = (
	ecosystem: PypiEcosystem,
	closures: ReadonlyArray<readonly [string, ReadonlyArray<PypiManifest>]>,
) =>
	ecosystem.settleEnvironments(
		closures.map(([environment, manifests]) => ({ environment, manifests })),
	);

describe("the interpreters a spec keeps", () => {
	const sdistOf = (name: string): PackageDist => numpyFile(`${name}-1.0.tar.gz`);
	/** A version of `name` with `wheels` and an sdist, each taking any Python 3. */
	const project = (name: string, ...wheels: ReadonlyArray<string>): PypiManifest => {
		const dists = [...wheels.map(numpyFile), sdistOf(name)];
		return {
			name,
			version: "1.0",
			edges: [],
			metadata: { yanked: false, spellings: ["1.0"], requiresPython: {} },
			dists: [dists[0] ?? wheel, ...dists.slice(1)],
		};
	};
	const pure = project("pure", "pure-1.0-py3-none-any.whl");
	const native = project(
		"native",
		"native-1.0-cp312-cp312-manylinux_2_17_x86_64.whl",
		"native-1.0-cp312-cp312-win_amd64.whl",
	);
	const split = project(
		"split",
		"split-1.0-cp312-cp312-manylinux_2_17_x86_64.whl",
		"split-1.0-cp313-cp313-win_amd64.whl",
	);
	const tool = project("tool", "tool-1.0-py3-none-manylinux_2_17_x86_64.whl");
	const sdistOnly = project("sdist-only");
	const stable = project("stable", "stable-1.0-cp38-abi3-manylinux_2_17_x86_64.whl");

	it.each([
		["a pure-Python closure", [], [pure]],
		["a closure whose sdist-only package publishes no wheel", [], [pure, sdistOnly]],
		["a closure with compiled wheels for Python 3.12", ["Python 3.13"], [pure, native]],
		["a closure with a platform wheel for any Python 3", [], [tool]],
		["a closure with an abi3 wheel from Python 3.8", [], [stable]],
	] as const)("leaves out for %s: %j", (_, expected, manifests) => {
		const environments = ["Python 3.13", "Python 3.12"];
		const left = leftOut(
			pypi,
			environments.map((environment) => [environment, manifests]),
		);

		expect(left.map((each) => each.environment)).toEqual(expected);
	});

	it("says which package's wheels leave the interpreter out", () => {
		expect(leftOut(pypi, [["Python 3.14", [native]]])).toEqual([
			{
				environment: "Python 3.14",
				reason: "native==1.0 publishes compiled wheels, and none for Python 3.14",
			},
		]);
	});

	it("leaves out none of the interpreters --python names", () => {
		const named = new PypiEcosystem({ python: targets("3.14", "3.12") });

		expect(leftOut(named, [["Python 3.14", [native]]])).toEqual([]);
	});

	it("leaves out every platform of an interpreter one of them is not served on", () => {
		const platforms = new PypiEcosystem({
			platforms: platformTargets([
				{ os: "linux", cpu: "x64" },
				{ os: "win32", cpu: "x64" },
			]),
		});
		const left = leftOut(platforms, [
			["Python 3.13 on linux-x64", [split]],
			["Python 3.13 on win32-x64", [split]],
			["Python 3.12 on linux-x64", [split]],
			["Python 3.12 on win32-x64", [pure]],
		]);

		expect(left).toEqual([
			{
				environment: "Python 3.13 on linux-x64",
				reason: "split==1.0 publishes compiled wheels, and none for Python 3.13 on linux-x64",
			},
			{
				environment: "Python 3.13 on win32-x64",
				reason: "split==1.0 publishes compiled wheels, and none for Python 3.13 on linux-x64",
			},
		]);
	});

	it.each([
		[
			["Python 3.13", "Python 3.10"],
			["3.13", "3.10"],
		],
		[[undefined], PYTHON_VERSIONS],
	] as const)(
		"records the interpreters %j kept, and that the default chose them",
		(environments, python) => {
			expect(pypi.manifestOptions(environments)).toEqual({
				python,
				pythonFrom: "default",
				platforms: "all",
				sdist: true,
			});
		},
	);
});
