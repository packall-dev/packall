import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { InputFileOptions, LockedEdge } from "@packall/core";
import { platformTargets } from "@packall/core";
import { PypiEcosystem } from "../src/ecosystem.js";
import type { PypiEdgeMetadata } from "../src/metadata/core-metadata.js";
import { parsePythonTargets } from "../src/python.js";

const read = (
	filePath: string,
	content: string,
	options: InputFileOptions = {},
	ecosystem = new PypiEcosystem(),
) => ecosystem.readInputFile(filePath, content, options);

const lockOf = (filePath: string, content: string, options: InputFileOptions = {}, dev = true) => {
	const result = read(filePath, content, options, new PypiEcosystem({ dev }));
	if (Result.isFailure(result)) throw result.failure;
	if (result.success.lockfile === undefined) throw new Error(`${filePath} read as no lock`);
	return result.success.lockfile;
};

const failureOf = (filePath: string, content: string, options: InputFileOptions = {}) => {
	const result = read(filePath, content, options);
	return Result.isFailure(result) ? result.failure : undefined;
};

const pinned = (edges: ReadonlyArray<LockedEdge<PypiEdgeMetadata>>) =>
	edges.map((edge) => `${edge.name}==${edge.version}`);

const PYLOCK = `
lock-version = "1.0"
created-by = "uv"
requires-python = ">=3.10"

[[packages]]
name = "Requests"
version = "2.32.3"
dependencies = [{ name = "idna" }]
wheels = [{ name = "requests-2.32.3-py3-none-any.whl", hashes = { sha256 = "aa" } }]

[[packages]]
name = "idna"
version = "3.20"
wheels = [{ name = "idna-3.20-py3-none-any.whl", hashes = { sha256 = "bb" } }]

[[packages]]
name = "colorama"
version = "0.4.6"
marker = "sys_platform == 'win32'"
wheels = [{ name = "colorama-0.4.6-py2.py3-none-any.whl", hashes = { sha256 = "cc" } }]

[[packages]]
name = "tool"
vcs = { type = "git", url = "https://git.example/tool.git", commit-id = "abc" }
`;

const UV_LOCK = `
version = 1
revision = 2
requires-python = ">=3.10"

[manifest]
members = ["app", "lib"]

[[package]]
name = "app"
version = "0.1.0"
source = { editable = "packages/app" }
dependencies = [
    { name = "lib" },
    { name = "requests", extra = ["socks"] },
]

[package.optional-dependencies]
fast = [{ name = "orjson" }]

[package.dev-dependencies]
dev = [{ name = "pytest" }]

[[package]]
name = "lib"
version = "0.1.0"
source = { editable = "packages/lib" }
dependencies = [
    { name = "numpy", version = "1.26.4", source = { registry = "https://pypi.org/simple" }, marker = "python_full_version < '3.12'" },
    { name = "numpy", version = "2.2.6", source = { registry = "https://pypi.org/simple" }, marker = "python_full_version >= '3.12'" },
    { name = "vendored" },
]

[[package]]
name = "requests"
version = "2.32.3"
source = { registry = "https://pypi.org/simple" }
dependencies = [{ name = "idna" }]

[package.optional-dependencies]
socks = [{ name = "pysocks" }]
security = [{ name = "missing" }]

[[package]]
name = "idna"
version = "3.20"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "pysocks"
version = "1.7.1"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "orjson"
version = "3.10.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "pytest"
version = "8.3.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "numpy"
version = "1.26.4"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "numpy"
version = "2.2.6"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "vendored"
version = "1.0.0"
source = { git = "https://git.example/vendored.git?rev=main#abc" }
`;

describe("pylock.toml", () => {
	it("makes every package an index serves a root, with its marker, and warns about the rest", () => {
		const lock = lockOf("pylock.toml", PYLOCK);

		expect.soft(lock.format).toBe("pylock");
		expect
			.soft(pinned(lock.roots))
			.toEqual(["requests==2.32.3", "idna==3.20", "colorama==0.4.6"]);
		expect.soft(lock.roots.map((root) => [root.optional, root.metadata.marker])).toEqual([
			[false, undefined],
			[false, undefined],
			[true, "sys_platform == 'win32'"],
		]);
		expect
			.soft(pinned(lock.packages.get("requests@2.32.3")?.dependencies ?? []))
			.toEqual(["idna==3.20"]);
		expect
			.soft(lock.warnings)
			.toEqual(["tool is pinned from version control, which no index serves — not bundled"]);
		expect.soft(lock.refresh).toBe("Write it again with uv, which wrote it.");
	});

	it("is read by its content, whatever its name", () => {
		expect(lockOf("pylock.dev.toml", PYLOCK).format).toBe("pylock");
	});

	it("refuses a lock-version other than 1.x", () => {
		expect(
			failureOf("pylock.toml", `lock-version = "2.0"\npackages = []\n`)?.message,
		).toContain("lock-version 2.0 is not one packall reads");
	});
});

describe("uv.lock", () => {
	it("takes the roots from every project on disk, through workspace members, with each extra and development group", () => {
		const lock = lockOf("uv.lock", UV_LOCK);

		expect.soft(lock.format).toBe("uv");
		expect
			.soft(pinned(lock.roots).toSorted())
			.toEqual(
				[
					"numpy==1.26.4",
					"numpy==2.2.6",
					"orjson==3.10.0",
					"pytest==8.3.0",
					"requests==2.32.3",
				].toSorted(),
			);
		expect
			.soft(lock.roots.map((root) => [root.name, root.label, root.optional]).toSorted())
			.toEqual(
				[
					["numpy", "requires", true],
					["numpy", "requires", true],
					["orjson", "extra fast", true],
					["pytest", "group dev", true],
					["requests", "requires", false],
				].toSorted(),
			);
		expect
			.soft(lock.warnings)
			.toEqual(["vendored is pinned from git, which no index serves — not bundled"]);
		expect.soft(lock.refresh).toBe("Run `uv lock` to bring the lockfile up to date.");
	});

	it("follows a registry project's dependencies and those of the extras the lock asks it for", () => {
		const lock = lockOf("uv.lock", UV_LOCK);

		expect
			.soft(pinned(lock.packages.get("requests@2.32.3")?.dependencies ?? []))
			.toEqual(["idna==3.20", "pysocks==1.7.1"]);
		expect.soft(lock.incomplete).toEqual([]);
	});

	it.each([
		[
			"packages/app",
			[
				"numpy==1.26.4",
				"numpy==2.2.6",
				"orjson==3.10.0",
				"pytest==8.3.0",
				"requests==2.32.3",
			],
		],
		["./packages/lib/", ["numpy==1.26.4", "numpy==2.2.6"]],
	])("takes the roots of the member at %j alone", (importer, roots) => {
		expect(pinned(lockOf("uv.lock", UV_LOCK, { importer }).roots).toSorted()).toEqual(roots);
	});

	it("leaves out development groups without dev", () => {
		expect(pinned(lockOf("uv.lock", UV_LOCK, {}, false).roots)).not.toContain("pytest==8.3.0");
	});

	it.each([
		[UV_LOCK, "packages/other", "it names no workspace member at packages/other"],
		["version = 1\npackage = []\n", undefined, "it names no project on disk"],
	])("refuses a lock with no project at the importer: %#", (content, importer, message) => {
		expect(failureOf("uv.lock", content, { importer })?.message).toContain(message);
	});

	it("reports a dependency the lock does not pin", () => {
		const content = UV_LOCK.replace(
			'{ name = "idna" }]',
			'{ name = "idna" }, { name = "gone" }]',
		);
		expect(lockOf("uv.lock", content).incomplete).toEqual(["requests==2.32.3 → gone"]);
	});

	it("refuses a version other than 1", () => {
		expect(failureOf("uv.lock", `version = 2\npackage = []\n`)?.message).toContain(
			"version 2 is not one packall reads",
		);
	});
});

describe("uv.lock, through projects no index serves", () => {
	const LOCK = `
version = 1

[manifest]
members = ["app", "lib"]

[[package]]
name = "app"
version = "0.1.0"
source = { editable = "packages/app" }
dependencies = [
    { name = "lib", marker = "sys_platform == 'win32'" },
    { name = "gitdep" },
]

[package.dev-dependencies]
dev = [{ name = "lib", extra = ["x"] }]

[[package]]
name = "lib"
version = "0.1.0"
source = { editable = "packages/lib" }
dependencies = [{ name = "colorama", marker = "python_version >= '3.9'" }]

[package.optional-dependencies]
x = [{ name = "rich" }]

[[package]]
name = "gitdep"
version = "1.0.0"
source = { git = "https://git.example/gitdep.git" }
dependencies = [{ name = "idna" }]

[[package]]
name = "colorama"
version = "0.4.6"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "rich"
version = "13.0.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "idna"
version = "3.20"
source = { registry = "https://pypi.org/simple" }
`;
	const app = lockOf("uv.lock", LOCK, { importer: "packages/app" });
	const root = (name: string) => app.roots.find((each) => each.name === name);

	it("keeps the marker of the edge to a member on the member's dependencies", () => {
		const colorama = lockOf("uv.lock", LOCK, { importer: "packages/app" }, false).roots.find(
			(each) => each.name === "colorama",
		);

		expect
			.soft(colorama?.metadata.marker)
			.toBe("(sys_platform == 'win32') and (python_version >= '3.9')");
		expect.soft(colorama?.optional).toBe(true);
	});

	it("gives a package two paths reach the marker of either", () => {
		expect(root("colorama")?.metadata.marker).toBe(
			"((sys_platform == 'win32') and (python_version >= '3.9')) or (python_version >= '3.9')",
		);
	});

	it("names the projects no index serves that the roots reach", () => {
		expect(app.unbundled?.map((pin) => pin.edge.name).toSorted()).toEqual(["gitdep", "lib"]);
	});

	it("follows a member again for an extra it was not yet followed for", () => {
		expect(root("rich")?.label).toBe("extra x");
	});

	it("follows a project from git through to its dependencies an index serves, with a warning", () => {
		expect.soft(root("idna")?.version).toBe("3.20");
		expect
			.soft(lockOf("uv.lock", LOCK).warnings)
			.toEqual(["gitdep is pinned from git, which no index serves — not bundled"]);
	});
});

/** A uv.lock of `packages` alone: name, then the TOML lines after its name. */
const uvLock = (manifest: string, packages: ReadonlyArray<readonly [string, string]>): string =>
	`version = 1\n${manifest}\n` +
	packages.map(([name, rest]) => `\n[[package]]\nname = "${name}"\n${rest}\n`).join("");

const REGISTRY = `version = "1.0.0"\nsource = { registry = "https://pypi.org/simple" }`;

describe("uv.lock, through several paths to one package", () => {
	it("merges the roots of two members into one, unconditional where either is", () => {
		const lock = lockOf(
			"uv.lock",
			uvLock(`[manifest]\nmembers = ["a", "b"]`, [
				[
					"a",
					`source = { editable = "a" }\ndependencies = [{ name = "foo", marker = "sys_platform == 'win32'", extra = ["x"] }]`,
				],
				["b", `source = { editable = "b" }\ndependencies = [{ name = "foo" }]`],
				["foo", REGISTRY],
			]),
		);

		expect
			.soft(lock.roots.map((root) => [root.name, root.optional, root.metadata.marker]))
			.toEqual([["foo", false, undefined]]);
		expect.soft(lock.roots[0]?.metadata.extras).toEqual(["x"]);
	});

	it("follows a project again along a second path, so neither path's packages are lost", () => {
		const lock = lockOf(
			"uv.lock",
			uvLock("", [
				[
					"app",
					`source = { virtual = "." }\ndependencies = [{ name = "left", marker = "sys_platform == 'win32'" }, { name = "right", marker = "sys_platform == 'linux'" }]`,
				],
				[
					"left",
					`source = { git = "https://git.example/left" }\ndependencies = [{ name = "helper" }]`,
				],
				[
					"right",
					`source = { git = "https://git.example/right" }\ndependencies = [{ name = "helper" }]`,
				],
				[
					"helper",
					`source = { git = "https://git.example/helper" }\ndependencies = [{ name = "leaf" }]`,
				],
				["leaf", REGISTRY],
			]),
		);

		expect(lock.roots.map((root) => root.metadata.marker)).toEqual([
			"(sys_platform == 'win32') or (sys_platform == 'linux')",
		]);
	});

	it("tells two projects of one name and version apart by the source a dependency names", () => {
		const lock = lockOf(
			"uv.lock",
			uvLock("", [
				[
					"app",
					`source = { virtual = "." }\ndependencies = [{ name = "foo", version = "1.0.0", source = { git = "https://git.example/foo" } }]`,
				],
				["foo", REGISTRY],
				[
					"foo",
					`version = "1.0.0"\nsource = { git = "https://git.example/foo" }\ndependencies = [{ name = "bar" }]`,
				],
				["bar", REGISTRY],
			]),
		);

		expect(pinned(lock.roots)).toEqual(["bar==1.0.0"]);
	});

	it("keeps only the packages the selected member reaches", () => {
		const lock = lockOf("uv.lock", UV_LOCK, { importer: "packages/lib" });

		expect([...lock.packages.keys()].toSorted()).toEqual(["numpy@1.26.4", "numpy@2.2.6"]);
	});
});

describe("uv.lock, choosing the projects whose dependencies are the roots", () => {
	const GROUPS = `[manifest]\nmembers = ["app"]\n\n[manifest.dependency-groups]\ndev = [{ name = "ruff", specifier = ">=0.15" }]`;
	const WORKSPACE = uvLock(GROUPS, [
		["app", `source = { editable = "packages/app" }\ndependencies = [{ name = "foo" }]`],
		["foo", REGISTRY],
		["ruff", REGISTRY],
	]);

	it.each([
		["every member, and the root's groups", {}, true, ["foo==1.0.0", "ruff==1.0.0"]],
		["without the root's groups under --prod", {}, false, ["foo==1.0.0"]],
		["the member at the importer alone", { importer: "packages/app" }, true, ["foo==1.0.0"]],
	])("takes %s", (_, options, dev, roots) => {
		expect(pinned(lockOf("uv.lock", WORKSPACE, options, dev).roots).toSorted()).toEqual(roots);
	});

	it("reads a workspace whose root has groups and no project", () => {
		const lock = lockOf("uv.lock", uvLock(GROUPS, [["ruff", REGISTRY]]));

		expect(pinned(lock.roots)).toEqual(["ruff==1.0.0"]);
	});

	it("leaves out a path project only a development group asks for under --prod", () => {
		const lock = lockOf(
			"uv.lock",
			uvLock("", [
				[
					"app",
					`source = { editable = "." }\ndependencies = [{ name = "idna" }]\n\n[package.dev-dependencies]\ndev = [{ name = "dev-helper" }]`,
				],
				[
					"dev-helper",
					`source = { directory = "dev-helper" }\ndependencies = [{ name = "rich" }]`,
				],
				["idna", REGISTRY],
				["rich", REGISTRY],
			]),
			{},
			false,
		);

		expect(pinned(lock.roots)).toEqual(["idna==1.0.0"]);
	});
});

/** A workspace whose root is not a project, with one development-group requirement. */
const rootGroup = (requirement: string) =>
	`[manifest]\nmembers = ["app"]\n\n[manifest.dependency-groups]\ndev = [${requirement}]`;

/** A pylock.toml entry for foo 1.0 on `os`, and the helper it depends on there. */
const fooOn = (os: string) =>
	`\n[[packages]]\nname = "foo"\nversion = "1.0"\nmarker = "sys_platform == '${os}'"\ndependencies = [{ name = "${os}-helper" }]\n` +
	`\n[[packages]]\nname = "${os}-helper"\nversion = "1.0"\nmarker = "sys_platform == '${os}'"\n`;

describe("uv.lock, what the selected roots reach", () => {
	const FORKS: ReadonlyArray<readonly [string, string]> = [
		[
			"app",
			`source = { editable = "app" }\ndependencies = [{ name = "idna", version = "3.10", source = { registry = "https://pypi.org/simple" }, marker = "python_full_version < '3.12'" }]`,
		],
		[
			"idna",
			`version = "3.10"\nsource = { registry = "https://pypi.org/simple" }\nresolution-markers = ["python_full_version < '3.12'"]`,
		],
		[
			"idna",
			`version = "3.11"\nsource = { registry = "https://pypi.org/simple" }\nresolution-markers = ["python_full_version >= '3.12'"]`,
		],
	];

	it.each([
		[
			"each fork a broad specifier admits, under the fork's marker",
			'{ name = "idna", specifier = ">=3" }',
			[
				["idna==3.10", "python_full_version < '3.12'"],
				["idna==3.11", "python_full_version >= '3.12'"],
			],
		],
		[
			"the one fork a narrow specifier admits, still under its marker",
			'{ name = "idna", specifier = "==3.11" }',
			[
				["idna==3.10", "python_full_version < '3.12'"],
				["idna==3.11", "python_full_version >= '3.12'"],
			],
		],
	])("pins a workspace root's group requirement to %s", (_, requirement, roots) => {
		const lock = lockOf("uv.lock", uvLock(rootGroup(requirement), FORKS));

		expect.soft(lock.incomplete).toEqual([]);
		expect
			.soft(lock.roots.map((root) => [`${root.name}==${root.version}`, root.metadata.marker]))
			.toEqual(roots);
	});

	it("reports a workspace root's group requirement that no locked version satisfies", () => {
		const lock = lockOf(
			"uv.lock",
			uvLock(rootGroup('{ name = "ruff", specifier = ">=2" }'), [["ruff", REGISTRY]]),
		);

		expect(lock.incomplete).toEqual(["the workspace root → ruff"]);
	});
	it.each([
		[
			"a requirement an override replaces",
			`[manifest]\nmembers = ["app"]\noverrides = [{ name = "ruff", specifier = "==1.0.0" }]\n\n[manifest.dependency-groups]\ndev = [{ name = "ruff", specifier = "==0.9.0" }]`,
		],
		[
			"a requirement with a marker the lock pins nothing for",
			rootGroup(`{ name = "ruff", specifier = ">=2", marker = "sys_platform == 'linux'" }`),
		],
	])("does not report %s as missing", (_, manifest) => {
		const lock = lockOf(
			"uv.lock",
			uvLock(manifest, [
				["app", `source = { editable = "app" }`],
				["ruff", REGISTRY],
			]),
		);

		expect(lock.incomplete).toEqual([]);
	});

	it.each([
		[
			"each override, under the fork it resolved to",
			`overrides = [{ name = "idna", specifier = "==3.10", marker = "python_full_version < '3.12'" }, { name = "idna", specifier = "==3.11", marker = "python_full_version >= '3.12'" }]`,
			FORKS.slice(1),
			[
				["idna==3.10", "python_full_version < '3.12'"],
				["idna==3.11", "python_full_version >= '3.12'"],
			],
		],
		[
			"a marked override everywhere the lock resolved it",
			`overrides = [{ name = "idna", specifier = "==3.11", marker = "python_full_version >= '3.13'" }]`,
			[
				["idna", `version = "3.11"\nsource = { registry = "https://pypi.org/simple" }`],
			] as const,
			[["idna==3.11", undefined]],
		],
		[
			"the one override the lock resolved, without reporting the other",
			`overrides = [{ name = "idna", specifier = "==3.10", marker = "sys_platform == 'linux'" }, { name = "idna", specifier = "==3.11", marker = "sys_platform == 'win32'" }]`,
			[
				["idna", `version = "3.11"\nsource = { registry = "https://pypi.org/simple" }`],
			] as const,
			[["idna==3.11", undefined]],
		],
	])("pins a group requirement to %s", (_, overrides, packages, roots) => {
		const lock = lockOf(
			"uv.lock",
			uvLock(
				`[manifest]\nmembers = ["app"]\n${overrides}\n\n[manifest.dependency-groups]\ndev = [{ name = "idna", specifier = "==3.10" }]`,
				[["app", `source = { editable = "app" }`], ...packages],
			),
		);

		expect.soft(lock.incomplete).toEqual([]);
		expect
			.soft(lock.roots.map((root) => [`${root.name}==${root.version}`, root.metadata.marker]))
			.toEqual(roots);
	});

	it("follows the extras a workspace root's group asks for", () => {
		const lock = lockOf(
			"uv.lock",
			uvLock(rootGroup('{ name = "requests", specifier = "==1.0.0", extras = ["socks"] }'), [
				[
					"requests",
					`${REGISTRY}\n\n[package.optional-dependencies]\nsocks = [{ name = "pysocks" }]`,
				],
				["pysocks", REGISTRY],
			]),
		);

		expect(pinned(lock.packages.get("requests@1.0.0")?.dependencies ?? [])).toEqual([
			"pysocks==1.0.0",
		]);
	});

	const TWO_MEMBERS = uvLock(`[manifest]\nmembers = ["a", "b"]`, [
		["a", `source = { editable = "a" }\ndependencies = [{ name = "foo" }]`],
		["b", `source = { editable = "b" }\ndependencies = [{ name = "bar" }]`],
		["foo", `${REGISTRY}\ndependencies = [{ name = "helper" }]`],
		["helper", `version = "1.0.0"\nsource = { git = "https://git.example/helper" }`],
		["bar", `${REGISTRY}\ndependencies = [{ name = "gone" }]`],
	]);

	it("reports only the gaps and warnings of what the selected member reaches", () => {
		const lock = lockOf("uv.lock", TWO_MEMBERS, { importer: "a" });

		expect.soft(lock.incomplete).toEqual([]);
		expect
			.soft(lock.warnings)
			.toEqual(["helper is pinned from git, which no index serves — not bundled"]);
	});

	it.each([
		["leaves out an extra only another member asks for", { importer: "a" }, []],
		["follows an extra a selected member asks for", {}, ["foo==1.0.0 → gone"]],
	])("%s", (_, options, incomplete) => {
		const lock = lockOf(
			"uv.lock",
			uvLock(`[manifest]\nmembers = ["a", "b"]`, [
				["a", `source = { editable = "a" }\ndependencies = [{ name = "foo" }]`],
				[
					"b",
					`source = { editable = "b" }\ndependencies = [{ name = "foo", extra = ["x"] }]`,
				],
				["foo", `${REGISTRY}\n\n[package.optional-dependencies]\nx = [{ name = "gone" }]`],
			]),
			options,
		);

		expect(lock.incomplete).toEqual(incomplete);
	});

	it("names a project no index serves that a registry package reaches", () => {
		expect(lockOf("uv.lock", TWO_MEMBERS, { importer: "a" }).unbundled).toMatchObject([
			{ from: "foo@1.0.0", edge: { name: "helper" } },
		]);
	});

	it("refuses one version of a project from two indexes", () => {
		const content = uvLock("", [
			["app", `source = { virtual = "." }\ndependencies = [{ name = "foo" }]`],
			["foo", REGISTRY],
			["foo", `version = "1.0.0"\nsource = { registry = "https://other.example/simple" }`],
		]);

		expect(failureOf("uv.lock", content)?.message).toContain(
			"it pins foo 1.0.0 from two indexes, and packall reads one",
		);
	});
});

describe("pylock.toml, one version in several entries", () => {
	it.each([
		["win32", "linux"],
		["linux", "win32"],
	])("keeps the dependencies of every entry, %s's first", (first, second) => {
		const lock = lockOf("pylock.toml", `lock-version = "1.0"\n${fooOn(first)}${fooOn(second)}`);

		expect
			.soft(pinned(lock.packages.get("foo@1.0")?.dependencies ?? []).toSorted())
			.toEqual(["linux-helper==1.0", "win32-helper==1.0"]);
		expect
			.soft(lock.roots.find((root) => root.name === "foo")?.metadata.marker)
			.toBe(`(sys_platform == '${first}') or (sys_platform == '${second}')`);
	});
});
describe("pylock.toml, a dependency of one of several entries", () => {
	const LOCK = `lock-version = "1.0"

[[packages]]
name = "foo"
version = "1.0"
marker = "sys_platform == 'win32'"
dependencies = [{ name = "bar", marker = "sys_platform == 'win32'" }]

[[packages]]
name = "foo"
version = "1.0"
marker = "sys_platform == 'linux'"
dependencies = [{ name = "helper" }]

[[packages]]
name = "helper"
version = "1.0"

[[packages]]
name = "bar"
version = "1.0"
marker = "sys_platform == 'win32'"

[[packages]]
name = "bar"
version = "2.0"
marker = "sys_platform == 'linux'"
`;
	const edges = lockOf("pylock.toml", LOCK).packages.get("foo@1.0")?.dependencies ?? [];

	it("keeps the marker of the entry the edge leaves", () => {
		expect(edges.find((edge) => edge.name === "helper")?.metadata.marker).toBe(
			"sys_platform == 'linux'",
		);
	});

	it("picks the entry a dependency's marker names", () => {
		expect(pinned(edges).toSorted()).toEqual(["bar==1.0", "helper==1.0"]);
	});

	it("picks between entries of one version by a dependency's marker, keeping that entry's marker", () => {
		const lock = lockOf(
			"pylock.toml",
			`lock-version = "1.0"\n` +
				`\n[[packages]]\nname = "app"\nversion = "1.0"\ndependencies = [{ name = "bar", version = "1.0", marker = "sys_platform == 'linux'" }]\n` +
				`\n[[packages]]\nname = "bar"\nversion = "1.0"\nmarker = "sys_platform == 'win32'"\n` +
				`\n[[packages]]\nname = "bar"\nversion = "1.0"\nmarker = "sys_platform == 'linux'"\n`,
		);

		expect(
			lock.packages.get("app@1.0")?.dependencies.map((edge) => edge.metadata.marker),
		).toEqual(["sys_platform == 'linux'"]);
	});
});

describe("other input files", () => {
	it("requires no dependency with a marker, a direct reference or a uv source of its own", () => {
		const result = read(
			"pyproject.toml",
			[
				"[project]",
				'dependencies = ["requests", "lib", "tool @ git+https://git.example/tool.git"]',
				"[tool.uv.sources]",
				"lib = { workspace = true }",
			].join("\n"),
		);

		expect(Result.isSuccess(result) && result.success.required).toEqual(["requests"]);
	});
	it("reads a pyproject.toml as a manifest, requiring each dependency without a marker", () => {
		const result = read(
			"pyproject.toml",
			`[project]\nname = "app"\ndependencies = ["Requests>=2", "colorama; sys_platform == 'win32'"]\n`,
		);

		expect(Result.isSuccess(result) && result.success).toEqual({
			kind: "manifest",
			specs: [
				{ name: "requests", selector: { _tag: "Range", range: ">=2" }, raw: "Requests>=2" },
				{
					name: "colorama",
					selector: { _tag: "Tag", tag: "latest" },
					condition: "sys_platform == 'win32'",
					raw: "colorama; sys_platform == 'win32'",
				},
			],
			warnings: [],
			required: ["requests"],
		});
	});

	it.each([
		[
			"poetry.lock",
			`[[package]]\nname = "a"\n\n[metadata]\nlock-version = "2.0"\n`,
			"a poetry.lock",
		],
		["pdm.lock", `[[package]]\nname = "a"\n\n[metadata]\nlock_version = "4.5"\n`, "a pdm.lock"],
		["broken.toml", 'name = "a\n', "not valid TOML"],
		["empty.toml", "  \n", "file is empty"],
	])("refuses %s", (filePath, content, message) => {
		expect(failureOf(filePath, content)?.message).toContain(message);
	});

	it.each([
		["settings.toml", `[server]\nport = 1\n`],
		["package.json", `{ "dependencies": { "react": "^19" } }`],
		["notes.txt", "react@19\nnot a requirement\n"],
	])("does not recognise %s", (filePath, content) => {
		expect(failureOf(filePath, content)?._tag).toBe("UnrecognizedInputFileError");
	});
});

const edge = (marker: string | undefined): LockedEdge<PypiEdgeMetadata> => ({
	name: "numpy",
	version: "1.26.4",
	requirement: "1.26.4",
	optional: true,
	label: "requires",
	metadata: { extras: [], marker, url: undefined },
});

describe("a lock's graph, resolved for no one environment", () => {
	const python = Result.getOrThrow(parsePythonTargets(["3.12"]));
	const ecosystem = new PypiEcosystem({
		python,
		platforms: platformTargets([{ os: "linux", cpu: "x64" }]),
	});

	it.each([
		["python_full_version < '3.12'", false],
		["python_full_version >= '3.12'", true],
		["sys_platform == 'win32'", false],
		["'dev' in dependency_groups", true],
		[undefined, true],
	])("follows an edge marked %j as the run's environments decide: %j", (marker, follows) => {
		expect(ecosystem.followsEdge(edge(marker), [], undefined)).toBe(follows);
	});
});
