import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { BadArgument, PlatformError } from "effect/PlatformError";
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { IncludedFile, InputFileOptions, PackageDist } from "@packall/core";
import {
	HashEncoding,
	makeEcosystems,
	parsePlatformTarget,
	platformTargets,
	readInputFile,
} from "@packall/core";
import { PypiEcosystem } from "../src/ecosystem.js";
import type { PypiManifest, PypiPackument } from "../src/project-page.js";
import { parsePythonTargets, PYTHON_VERSIONS } from "../src/python.js";
import { PypiFileSettings } from "../src/settings.js";

const read = (
	filePath: string,
	content: string,
	options: InputFileOptions = {},
	ecosystem = new PypiEcosystem(),
) => ecosystem.readInputFile(filePath, content, options);

const resultOf = (filePath: string, content: string, options: InputFileOptions = {}) =>
	Result.getOrThrow(read(filePath, content, options));

const failureOf = (filePath: string, content: string, options: InputFileOptions = {}) => {
	const result = read(filePath, content, options);
	return Result.isFailure(result) ? result.failure : undefined;
};

const settingsOf = (settings: unknown) =>
	settings instanceof PypiFileSettings ? settings.options : undefined;

/**
 * Finds the files of `files` by their path against the including file's
 * directory, `..` aside, as the run finds the files it read.
 */
const including = (files: Readonly<Record<string, string>>): InputFileOptions => ({
	included: (from: string, path: string): IncludedFile | undefined => {
		const directory = from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "";
		const found = `${directory}${path}`;
		const content = files[found];
		return content === undefined ? undefined : { path: found, content };
	},
});

describe("a requirements file", () => {
	it.each([
		["requests==2.32.3", "requests", { _tag: "Range", range: "==2.32.3" }],
		["Requests [socks] >= 2.31", "requests", { _tag: "Range", range: ">=2.31" }],
		["idna", "idna", { _tag: "Tag", tag: "latest" }],
		["tomli>=1.1 ; python_version < '3.11'", "tomli", { _tag: "Range", range: ">=1.1" }],
	])("reads %j as a spec of %s", (line, name, selector) => {
		const [spec] = resultOf("requirements.txt", `${line}\n`).specs;

		expect.soft(spec?.name).toBe(name);
		expect.soft(spec?.selector).toEqual(selector);
		expect.soft(spec?.raw).toBe(line);
	});

	it("reads a manifest no lockfile pins, with each line's extras and marker", () => {
		const result = resultOf(
			"deps.in",
			"requests[socks]>=2.31; python_version >= '3.9'\nidna  # a comment\n",
		);

		expect.soft(result.kind).toBe("manifest");
		expect.soft(result.lockable).toBe(false);
		expect.soft(result.specs[0]).toMatchObject({
			features: ["socks"],
			condition: "python_version >= '3.9'",
		});
		expect.soft(result.specs.map((spec) => spec.name)).toEqual(["requests", "idna"]);
	});

	it("joins a line ending in a backslash to the next, and cuts a comment only after whitespace", () => {
		const result = resultOf(
			"requirements.txt",
			[
				"requests>=2.31,\\",
				"    <3",
				"# a whole line",
				"pkg @ https://files.example/pkg-1.0-py3-none-any.whl#sha256=abc",
			].join("\n"),
		);

		expect.soft(result.specs.map((spec) => spec.raw)).toEqual(["requests>=2.31,    <3"]);
		expect
			.soft(result.warnings)
			.toEqual([
				"requirements.txt:4: pkg @ https://files.example/pkg-1.0-py3-none-any.whl#sha256=abc is a direct reference, which no index serves — not bundled",
			]);
	});

	it.each([
		[
			"-e .",
			"requirements.txt:1: -e . is an editable install, which no index serves — not bundled",
		],
		[
			"--index-url https://pypi.example/simple",
			"requirements.txt:1: --index-url is not followed — --registry names the index",
		],
		[
			"--extra-index-url=https://pypi.example/simple",
			"requirements.txt:1: --extra-index-url is not followed — --registry names the index",
		],
		["-f ./wheels", "requirements.txt:1: -f is not followed — --registry names the index"],
		[
			"--no-index",
			"requirements.txt:1: --no-index is not followed — --registry names the index",
		],
		[
			"./vendor/pkg-1.0.tar.gz",
			"requirements.txt:1: ./vendor/pkg-1.0.tar.gz is a path or a URL, which no index serves — not bundled",
		],
		[
			"https://files.example/pkg-1.0-py3-none-any.whl",
			"requirements.txt:1: https://files.example/pkg-1.0-py3-none-any.whl is a path or a URL, which no index serves — not bundled",
		],
		["--trusted-host pypi.example", "requirements.txt:1: --trusted-host is not read"],
		[
			"requests --config-settings key=value",
			"requirements.txt:1: --config-settings is not read",
		],
		[
			"private @ https://user:secret@files.example/private.whl",
			"requirements.txt:1: private @ https://<redacted>@files.example/private.whl is a direct reference, which no index serves — not bundled",
		],
		[
			"-e https:\\user:dummy@git.example/app.git",
			"requirements.txt:1: -e https:\\<redacted>@git.example/app.git is an editable install, which no index serves — not bundled",
		],
		[
			"-e https:user:dummy@git.example/app.git",
			"requirements.txt:1: -e https:<redacted>@git.example/app.git is an editable install, which no index serves — not bundled",
		],
		[
			"-e https:\\\\user:dummy@git.example/app.git",
			"requirements.txt:1: -e https:\\\\<redacted>@git.example/app.git is an editable install, which no index serves — not bundled",
		],
		[
			"-e https://user:p@ss word@git.example/app.git",
			"requirements.txt:1: -e https://<redacted>@git.example/app.git is an editable install, which no index serves — not bundled",
		],
		[
			"-e https://user:a secret@git.example/app.git",
			"requirements.txt:1: -e https://<redacted>@git.example/app.git is an editable install, which no index serves — not bundled",
		],
		[
			"-e git+https://token@git.example/app.git#egg=app",
			"requirements.txt:1: -e git+https://<redacted>@git.example/app.git#egg=app is an editable install, which no index serves — not bundled",
		],
	])("reads %j with a warning", (line, warning) => {
		const result = resultOf("requirements.txt", `${line}\nidna\n`);

		expect(result.warnings).toEqual(warning === undefined ? [] : [warning]);
	});

	it("adds the requirements -r includes, and takes -c's as constraints, each file once", () => {
		const root = "-r base.txt\n-c constraints.txt\nrequests\n";
		const result = resultOf(
			"app/requirements.txt",
			root,
			including({
				"app/requirements.txt": root,
				"app/base.txt": "idna\n-r requirements.txt\n-r more/extra.txt\n",
				"app/more/extra.txt": "certifi\n",
				"app/constraints.txt": "urllib3<2\n-c pins.txt\n",
				"app/pins.txt": "idna<4; python_version < '3.9'\n",
			}),
		);

		expect.soft(result.specs.map((spec) => spec.name)).toEqual(["idna", "certifi", "requests"]);
		expect
			.soft(settingsOf(result.settings)?.constraints)
			.toEqual(["urllib3<2", "idna<4; python_version < '3.9'"]);
	});

	it("reads what a constraints file includes with -r as requirements, and a file again by the other option", () => {
		const result = resultOf(
			"requirements.txt",
			"-c constraints.txt\n-r pins.txt\nrequests\n",
			including({
				"constraints.txt": "urllib3<2\n-r base.txt\n-c pins.txt\n",
				"base.txt": "flask\n",
				"pins.txt": "idna<4\n",
			}),
		);

		expect.soft(result.specs.map((spec) => spec.name)).toEqual(["flask", "idna", "requests"]);
		expect.soft(settingsOf(result.settings)?.constraints).toEqual(["urllib3<2", "idna<4"]);
	});

	it("does not continue a comment line that ends in a backslash", () => {
		const result = resultOf("requirements.txt", "# C:\\tools\\\nrequests\nnumpy\n");

		expect(result.specs.map((spec) => spec.name)).toEqual(["requests", "numpy"]);
	});

	it.each([
		["requirements.lock", "# generated by rye\n-e file:.\ncertifi==2024.8.30\n"],
		["requirements-dev.lock", "certifi==2024.8.30\n"],
	])("reads %s as a requirements file", (filePath, content) => {
		expect(resultOf(filePath, content).specs.map((spec) => spec.name)).toEqual(["certifi"]);
	});

	it.each(["uv.lock", "poetry.lock", "app/pdm.lock", "pyproject.toml"])(
		"refuses %s when it is not TOML",
		(filePath) => {
			expect(failureOf(filePath, "certifi==2024.8.30\n")?.message).toContain(
				"not valid TOML",
			);
		},
	);

	it.each([
		["a list of specs pinned with @", "react@18.2.0\nlodash\n"],
		["a list of scoped specs", "@types/node\nlodash\n"],
		["a list of specs with a review comment", "lodash\nreact@^18 // approved\n"],
	])("does not recognise %s", (_, content) => {
		expect(failureOf("approved.txt", content)?._tag).toBe("UnrecognizedInputFileError");
	});

	it.each([
		[
			"a file it includes was not read",
			"-r missing.txt\nidna\n",
			"requirements.txt:1 includes missing.txt, which was not read",
		],
		[
			"a line among requirements does not read",
			"idna\nrequests ==\n",
			'requirements.txt:2: "requests ==" is not a requirement',
		],
		["it holds only constraints", "-c constraints.txt\n", "it names no requirement to bundle"],
		["it holds only warnings", "-e .\n", "it names no requirement to bundle"],
		[
			"it is a setup.py",
			"from setuptools import setup\n\nsetup(name='app')\n",
			"uv pip compile setup.py -o requirements.txt",
		],
	])("refuses a requirements file where %s", (_, content, message) => {
		const failure = failureOf(
			"requirements.txt",
			content,
			including({ "constraints.txt": "urllib3<2\n" }),
		);

		expect.soft(failure?._tag).toBe("InvalidInputFileError");
		expect.soft(failure?.message).toContain(message);
	});

	it.each(["-r", "-c"])("refuses a URL that %s includes, without its credentials", (option) => {
		const failure = failureOf(
			"requirements.txt",
			`${option} https://user:FAKE_TOKEN@mirror.example/other.txt?token=FAKE_QUERY\nidna\n`,
		);

		expect.soft(failure?._tag).toBe("InvalidInputFileError");
		expect
			.soft(failure?.message)
			.toContain(
				"requirements.txt:1 includes https://<redacted>@mirror.example/other.txt, a URL, which is not fetched",
			);
		expect.soft(failure?.message).not.toContain("FAKE_TOKEN");
		expect.soft(failure?.message).not.toContain("FAKE_QUERY");
	});

	it("refuses a .py file by name, whatever it holds", () => {
		expect(failureOf("setup.py", "print('hello')\n")?.message).toContain(
			"uv pip compile setup.py -o requirements.txt",
		);
	});

	it.each([
		["LF", "\n"],
		["CRLF", "\r\n"],
	])(
		"reads a file whose every requirement is pinned with == and --hash as a lock with no edges, with %s line ends",
		(_, end) => {
			const result = resultOf(
				"requirements.txt",
				[
					"requests==2.32.3 \\",
					"    --hash=sha256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA \\",
					"    --hash=sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
					"colorama==0.4.6 --hash sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc ; sys_platform == 'win32'",
				].join(end),
			);

			expect.soft(result.kind).toBe("lockfile");
			expect
				.soft(result.specs.map((spec) => spec.raw))
				.toEqual(["requests==2.32.3", "colorama==0.4.6"]);
			expect.soft(result.lockfile?.format).toBe("requirements");
			expect.soft([...(result.lockfile?.packages.values() ?? [])]).toEqual([
				{ name: "requests", version: "2.32.3", dependencies: [] },
				{ name: "colorama", version: "0.4.6", dependencies: [] },
			]);
			expect
				.soft(result.lockfile?.roots.map((root) => root.metadata.marker))
				.toEqual([undefined, undefined]);
			expect.soft(result.lockable).toBe(false);
			expect.soft(settingsOf(result.settings)?.hashes).toEqual(
				new Map([
					[
						"requests==2.32.3",
						[
							{
								marker: undefined,
								hashes: [
									"sha256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
									"sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
								],
							},
						],
					],
					[
						"colorama==0.4.6",
						[
							{
								marker: undefined,
								hashes: [
									"sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
								],
							},
						],
					],
				]),
			);
		},
	);

	it("keeps each pinned line's hashes under its marker", () => {
		const result = resultOf(
			"requirements.txt",
			[
				"demo==1.0 ; python_version < '3.11' --hash=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
				"demo==1.0 ; python_version >= '3.11' --hash=sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			].join("\n"),
		);

		expect(settingsOf(result.settings)?.hashes?.get("demo==1.0")).toEqual([
			{
				marker: "python_version < '3.11'",
				hashes: ["sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
			},
			{
				marker: "python_version >= '3.11'",
				hashes: ["sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
			},
		]);
	});

	it.each([
		[
			"excludes",
			"idna<3\n",
			"idna==3.10 is pinned to a version the constraint idna<3 excludes",
		],
		["admits", "idna>=3\n", undefined],
	])("reads hash pins against a constraint that %s them", (_, constraint, message) => {
		const result = read(
			"requirements.txt",
			"-c constraints.txt\nidna==3.10 --hash=sha256:abcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcd\n",
			including({ "constraints.txt": constraint }),
		);

		const failure = Result.isFailure(result) ? result.failure.message : undefined;

		expect(failure?.includes(message ?? "") ?? false).toBe(message !== undefined);
	});

	it("warns of a constraint with a marker that excludes a hash pin", () => {
		const result = resultOf(
			"requirements.txt",
			"-c constraints.txt\nidna==3.10 --hash=sha256:abcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcd\n",
			including({ "constraints.txt": "idna<3; python_version < '3.9'\n" }),
		);

		expect(result.warnings).toEqual([
			"idna==3.10 is pinned to a version idna<3; python_version < '3.9' excludes where its marker holds, which a pin is not checked against",
		]);
	});

	it.each(["sha256:", "sha256:xyz", `md5:${"a".repeat(32)}`])(
		"refuses the malformed hash %s",
		(hash) => {
			expect(failureOf("requirements.txt", `idna==3.10 --hash=${hash}\n`)?.message).toContain(
				`requirements.txt:1: --hash ${hash} is not a sha256, sha384 or sha512 digest in hex`,
			);
		},
	);

	it("refuses a hash pin that lists no sha256 hash", () => {
		expect(
			failureOf(
				"requirements.txt",
				"demo==1.0 --hash=sha512:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff\n",
			)?.message,
		).toContain(
			"demo==1.0 lists no sha256 --hash, the hash an index publishes, so its files cannot be checked",
		);
	});

	it("reads a pinned line's marker before its options, onto its root", () => {
		const result = resultOf(
			"requirements.txt",
			"colorama==0.4.6 ; sys_platform == 'win32' --hash=sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc\n",
		);

		expect.soft(result.kind).toBe("lockfile");
		expect
			.soft(result.lockfile?.roots.map((root) => root.metadata.marker))
			.toEqual(["sys_platform == 'win32'"]);
	});

	it.each([
		[
			"a line has no hash",
			"requests==2.32.3 --hash=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\nidna==3.10\n",
		],
		[
			"a hashed line is a range",
			"requests>=2 --hash=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n",
		],
		[
			"a hashed line pins a wildcard",
			"requests==2.* --hash=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n",
		],
	])("reads hashes as a manifest's, unchecked, where %s", (_, content) => {
		const result = resultOf("requirements.txt", content);

		expect.soft(result.kind).toBe("manifest");
		expect
			.soft(result.warnings.at(-1))
			.toMatch(
				/requirements list --hash, which is checked only when every requirement is pinned/,
			);
	});
});

describe("a pyproject.toml", () => {
	const PYPROJECT = [
		"[project]",
		'name = "App"',
		'requires-python = ">=3.11"',
		'dependencies = ["requests>=2", "shared", "tool @ git+https://git.example/tool.git"]',
		"[project.optional-dependencies]",
		'socks = ["PySocks>=1.5.6"]',
		'all = ["app[socks]"]',
		"[dependency-groups]",
		'dev = ["pytest>=8", { include-group = "lint" }]',
		'lint = ["ruff"]',
		"[build-system]",
		'requires = ["hatchling"]',
		"[tool.uv.sources]",
		"shared = { workspace = true }",
		'requests = { index = "mirror" }',
	].join("\n");

	it.each([
		[true, ["requests", "pysocks", "pytest", "ruff", "hatchling"]],
		[false, ["requests", "pysocks", "hatchling"]],
	])(
		"with development groups %j, bundles its dependencies, extras, groups and build requirements",
		(dev, names) => {
			const result = Result.getOrThrow(
				read("pyproject.toml", PYPROJECT, {}, new PypiEcosystem({ dev })),
			);

			expect.soft(result.kind).toBe("manifest");
			expect.soft(result.lockable).toBeUndefined();
			expect.soft(result.specs.map((spec) => spec.name)).toEqual(names);
			// Each has a source of its own, which a lock may pin from elsewhere.
			expect.soft(result.required).toEqual([]);
			expect.soft(settingsOf(result.settings)).toEqual({ requiresPython: ">=3.11" });
		},
	);

	it("names each dependency no index serves", () => {
		expect(resultOf("pyproject.toml", PYPROJECT).warnings).toEqual([
			"[project].dependencies: shared comes from [tool.uv.sources], not an index — not bundled",
			"[project].dependencies: tool @ git+https://git.example/tool.git is a direct reference, which no index serves — not bundled",
		]);
	});

	it("names the dependencies [project].dynamic leaves to the build backend", () => {
		const result = resultOf(
			"pyproject.toml",
			'[project]\nname = "app"\ndynamic = ["version", "dependencies"]\n[build-system]\nrequires = ["setuptools"]\n',
		);

		expect.soft(result.specs.map((spec) => spec.name)).toEqual(["setuptools"]);
		expect
			.soft(result.warnings)
			.toEqual([
				"[project].dynamic: the build backend fills dependencies, which packall does not run — not bundled. Pass the project's lock, or the file the backend reads them from.",
			]);
	});

	it("reads [project] where Poetry declares dependencies too", () => {
		const result = resultOf(
			"pyproject.toml",
			'[project]\nname = "app"\ndependencies = ["requests"]\n[tool.poetry.dependencies]\npython = "^3.11"\nidna = "^3"\n',
		);

		expect(result.specs.map((spec) => spec.name)).toEqual(["requests"]);
	});

	it.each([
		[
			"a Poetry project",
			"pyproject.toml",
			'[tool.poetry]\nname = "app"\n[tool.poetry.dependencies]\npython = "^3.11"\nrequests = "^2.31"\n',
			"poetry export -f requirements.txt",
		],
		[
			"a Pipfile",
			"Pipfile",
			'[[source]]\nurl = "https://pypi.org/simple"\n[packages]\nrequests = "*"\n',
			"pipenv requirements --hash > requirements.txt",
		],
		[
			"a Pipfile.lock",
			"Pipfile.lock",
			'{ "_meta": { "hash": {} }, "default": {}, "develop": {} }',
			"pipenv requirements --hash > requirements.txt",
		],
	])("refuses %s, naming what to pass instead", (_, filePath, content, message) => {
		const failure = failureOf(filePath, content);

		expect.soft(failure?._tag).toBe("InvalidInputFileError");
		expect.soft(failure?.message).toContain(message);
	});
});

const EVERY_PYTHON = PYTHON_VERSIONS.map((version) => `Python ${version}`);

describe("requires-python", () => {
	it.each([
		[
			"a pylock.toml",
			"pylock.toml",
			'lock-version = "1.0"\nrequires-python = ">=3.10"\npackages = []\n',
		],
		[
			"a uv.lock",
			"uv.lock",
			'version = 1\nrequires-python = ">=3.10"\n[[package]]\nname = "app"\nversion = "0.1.0"\nsource = { virtual = "." }\n',
		],
	])("is read from %s", (_, filePath, content) => {
		expect(settingsOf(resultOf(filePath, content).settings)).toEqual({
			requiresPython: ">=3.10",
		});
	});

	it.each([
		[{ requiresPython: ">=3.12, <3.14" }, ["Python 3.13", "Python 3.12"], "requires-python"],
		[
			{ requiresPython: ">=3.12", python: Result.getOrThrow(parsePythonTargets(["3.9"])) },
			["Python 3.9"],
			"--python",
		],
		[{ requiresPython: ">=4" }, EVERY_PYTHON, "default"],
		[{ requiresPython: "not a specifier" }, EVERY_PYTHON, "default"],
		[{ requiresPython: ">=3.8" }, EVERY_PYTHON, "default"],
	])("narrows the default interpreters: %j", (options, environments, from) => {
		const ecosystem = new PypiEcosystem(options);

		expect.soft(ecosystem.environments()).toEqual(environments);
		expect.soft(ecosystem.manifestOptions([undefined]).pythonFrom).toBe(from);
	});
});

const dist = (filename: string, digest: string | undefined): PackageDist => ({
	tarball: `https://files.example/${filename}`,
	filename,
	hashes:
		digest === undefined ? [] : [{ algorithm: "sha256", digest, encoding: HashEncoding.Hex }],
});

const manifest = (
	version: string,
	dists: readonly [PackageDist, ...ReadonlyArray<PackageDist>],
): PypiManifest => ({
	name: "urllib3",
	version,
	edges: [],
	metadata: { yanked: false, spellings: [version], requiresPython: {} },
	dists,
});

const packument: PypiPackument = {
	name: "urllib3",
	distTags: {},
	versions: Object.fromEntries(
		["1.26.20", "2.2.3", "2.8.0"].map((version) => [
			version,
			manifest(version, [dist(`urllib3-${version}-py3-none-any.whl`, undefined)]),
		]),
	),
};

describe("constraints", () => {
	const constrained = new PypiEcosystem({
		python: Result.getOrThrow(parsePythonTargets(["3.8", "3.12"])),
		constraints: [
			"urllib3<2.5",
			"urllib3<2; python_version < '3.9'",
			"idna<3",
			"pkg @ https://x/pkg.whl",
		],
	});

	it.each([
		[{ _tag: "Tag", tag: "latest" } as const, "Python 3.12", ["2.2.3"]],
		[{ _tag: "Range", range: ">=1.26" } as const, "Python 3.12", ["2.2.3"]],
		[{ _tag: "Range", range: ">=1.26" } as const, "Python 3.8", ["1.26.20"]],
		[{ _tag: "Exact", version: "2.8.0" } as const, "Python 3.12", ["2.8.0"]],
	])("narrow %j in %s", (selector, environment, versions) => {
		const selected = constrained.selectVersions(packument, selector, {
			all: false,
			includePrerelease: false,
			environment,
		});

		expect(Result.getOrThrow(selected)).toEqual(versions);
	});

	it("leave a bare name one version under all", () => {
		const selected = constrained.selectVersions(
			packument,
			{ _tag: "Tag", tag: "latest" },
			{ all: true, includePrerelease: false, environment: "Python 3.12" },
		);

		expect(Result.getOrThrow(selected)).toEqual(["2.2.3"]);
	});

	it("apply none whose marker the environment does not decide", () => {
		const byPlatform = new PypiEcosystem({
			python: Result.getOrThrow(parsePythonTargets(["3.12"])),
			constraints: [
				"urllib3==1.26.20; sys_platform == 'win32'",
				"urllib3==2.2.3; sys_platform == 'linux'",
			],
		});
		const selected = byPlatform.selectVersions(
			packument,
			{ _tag: "Range", range: ">=1" },
			{ all: false, includePrerelease: false, environment: "Python 3.12" },
		);

		expect(Result.getOrThrow(selected)).toEqual(["2.8.0"]);
	});

	it("fail naming the specifier they leave", () => {
		const selected = constrained.selectVersions(
			packument,
			{ _tag: "Range", range: ">=2.5" },
			{ all: false, includePrerelease: false, environment: "Python 3.12" },
		);

		expect(Result.isFailure(selected) && selected.failure.message).toContain(">=2.5,<2.5");
	});
});

describe("hashes", () => {
	const WHEEL = "urllib3-2.8.0-py3-none-any.whl";
	const SDIST = "urllib3-2.8.0.tar.gz";
	const ZIP = "urllib3-2.8.0.zip";
	const files: readonly [PackageDist, ...ReadonlyArray<PackageDist>] = [
		{
			...dist(WHEEL, "aaa"),
			hashes: [
				{ algorithm: "sha256", digest: "aaa", encoding: HashEncoding.Hex },
				{ algorithm: "sha512", digest: "fff", encoding: HashEncoding.Hex },
			],
		},
		dist(SDIST, "bbb"),
		dist(ZIP, undefined),
	];
	const python = Result.getOrThrow(parsePythonTargets(["3.12"]));
	const pinnedBy = (
		...pins: ReadonlyArray<readonly [string | undefined, ReadonlyArray<string>]>
	) =>
		new PypiEcosystem({
			python,
			hashes: new Map([
				["urllib3==2.8.0", pins.map(([marker, hashes]) => ({ marker, hashes }))],
			]),
		});

	it.each([
		["a sha256 it lists", pinnedBy([undefined, ["sha256:AAA", "md5:zzz"]]), "2.8.0", [WHEEL]],
		["a version it does not pin", pinnedBy([undefined, ["sha256:aaa"]]), "2.2.3", [WHEEL]],
		["a sha512 it lists", pinnedBy([undefined, ["sha512:FFF"]]), "2.8.0", [WHEEL]],
		["a sha512 it does not list", pinnedBy([undefined, ["sha512:000"]]), "2.8.0", []],
		[
			"a hash of the line whose marker holds",
			pinnedBy(
				["python_version < '3.11'", ["sha256:aaa"]],
				["python_version >= '3.11'", ["sha256:bbb"]],
			),
			"2.8.0",
			[SDIST],
		],
	])("keep the files of a pinned version that match %s", (_, ecosystem, version, kept) => {
		expect(
			ecosystem
				.bundledFiles(manifest(version, files), ["Python 3.12"])
				.map((file) => file.filename),
		).toEqual(kept);
	});

	it.each([
		["no file matches", pinnedBy([undefined, ["sha256:000"]]), "2.8.0", true],
		["a file matches", pinnedBy([undefined, ["sha256:aaa"]]), "2.8.0", false],
		["the version is not pinned", pinnedBy([undefined, ["sha256:000"]]), "2.2.3", false],
	])("refuse a pinned version's files where %s", (_, ecosystem, version, refused) => {
		const reason = ecosystem.filesRefused(manifest(version, files), ["Python 3.12"]);

		expect(reason?.includes("no hash the index publishes for its files matches") ?? false).toBe(
			refused,
		);
	});

	it.each([
		["a lock's environment", ["3.12"], [undefined]],
		["each environment", ["3.10", "3.12"], ["Python 3.12", "Python 3.10"]],
	])(
		"allow a file's hash only where it installs and the pinning line's marker holds, in %s",
		(_, versions, environments) => {
			const paired: readonly [PackageDist, ...ReadonlyArray<PackageDist>] = [
				dist("urllib3-2.8.0-cp312-cp312-any.whl", "aaa"),
				dist(SDIST, "bbb"),
			];
			const ecosystem = new PypiEcosystem({
				python: Result.getOrThrow(parsePythonTargets(versions)),
				hashes: new Map([
					[
						"urllib3==2.8.0",
						[
							{ marker: "python_version < '3.11'", hashes: ["sha256:aaa"] },
							{ marker: "python_version >= '3.11'", hashes: ["sha256:bbb"] },
						],
					],
				]),
			});

			expect(
				ecosystem
					.bundledFiles(manifest("2.8.0", paired), environments)
					.map((file) => file.filename),
			).toEqual([SDIST]);
		},
	);

	it("refuse a pinned version whose every pinning line's marker fails where the run targets", () => {
		const reason = pinnedBy(["python_version < '3.11'", ["sha256:aaa"]]).filesRefused(
			manifest("2.8.0", files),
			[undefined],
		);

		expect(reason).toContain("no line of the input file that pins it with hashes applies");
	});

	it("refuse a pinned version none of whose files installs, rather than every file", () => {
		const incompatible: readonly [PackageDist, ...ReadonlyArray<PackageDist>] = [
			dist("urllib3-2.8.0-cp312-cp312-win_amd64.whl", "aaa"),
		];
		const ecosystem = new PypiEcosystem({
			python: Result.getOrThrow(parsePythonTargets(["3.12"])),
			platforms: platformTargets(
				["linux-x64"].flatMap((value) => parsePlatformTarget(value) ?? []),
				[],
			),
			hashes: new Map([["urllib3==2.8.0", [{ marker: undefined, hashes: ["sha256:aaa"] }]]]),
		});
		const pinned = manifest("2.8.0", incompatible);

		expect.soft(ecosystem.bundledFiles(pinned, [undefined])).toEqual([]);
		expect
			.soft(ecosystem.filesRefused(pinned, [undefined]))
			.toContain("none of its files installs");
	});
});

describe("includedFiles", () => {
	it.each([
		["-r base.txt\n-c constraints.txt\nrequests\n", ["base.txt", "constraints.txt"]],
		[
			"--requirement=a.txt\n--constraint b.txt\n-rc.txt\n# -r commented.txt\n",
			["a.txt", "b.txt", "c.txt"],
		],
		['[project]\ndependencies = ["requests"]\n', []],
		['[tool.example]\nnote = """\n-r docs/example.txt\n"""\n', []],
		['[example]\nnote = """\n-r docs/example.txt\n"""\n', []],
		['note = """\n-r docs/example.txt\n"""\n', []],
		['-r = """\n-r docs/example.txt\n"""\n', []],
		['-r= """example.txt"""\n', []],
		["-r= '''example.txt'''\n", []],
		["-r=123\n", []],
		["-r=true\n", []],
		['-r=["example.txt"]\n', []],
		['-r "deps folder/extra.txt"\nrequests\n', ["deps folder/extra.txt"]],
		['-r="base.txt"\n', ["base.txt"]],
		['--requirement="base.txt"\n--constraint="pins.txt"\n', ["base.txt", "pins.txt"]],
		["-r https://mirror.example/base.txt\n-c local.txt\n", ["local.txt"]],
	])("names the files %j includes", (content, paths) => {
		expect(new PypiEcosystem().includedFiles("requirements.txt", content)).toEqual(paths);
	});

	it("names the files a requirements file with a TOML name includes, as `-r` reads it", () => {
		expect
			.soft(new PypiEcosystem().includedFiles("deps.toml", "-r nested.txt\nidna\n"))
			.toEqual(["nested.txt"]);
		expect
			.soft(new PypiEcosystem().includedFiles("deps.toml", '-r="nested.txt"\n'))
			.toEqual(["nested.txt"]);
	});
});

const normalizeSlashes = (file: string) => file.replaceAll("\\", "/");

const readFromMemory = (entryPath: string, files: Readonly<Record<string, string>>) => {
	const touched: Array<string> = [];
	const fs = FileSystem.layerNoop({
		exists: (file) => {
			const key = normalizeSlashes(file);
			touched.push(key);
			return Effect.succeed(Object.hasOwn(files, key));
		},
		readFileString: (file) => {
			const key = normalizeSlashes(file);
			const content = files[key];
			return content === undefined
				? Effect.fail(
						new PlatformError(
							new BadArgument({
								module: "FileSystem",
								method: "readFileString",
								description: `no such file: ${key}`,
							}),
						),
					)
				: Effect.succeed(content);
		},
	});
	const run = Effect.result(
		readInputFile(entryPath, makeEcosystems(new PypiEcosystem()), {}),
	).pipe(Effect.provide(fs), Effect.provide(Path.layer));
	return Effect.runPromise(run).then((result) => ({ result, touched }));
};

describe("public readInputFile preloading", () => {
	it("preloads quoted includes including nested requirements with a .toml name", async () => {
		const { result, touched } = await readFromMemory("app/requirements.txt", {
			"app/requirements.txt": '--requirement="nested.toml"\n--constraint="pins.txt"\n',
			"app/nested.toml": '-r="leaf.txt"\n',
			"app/leaf.txt": "requests==2.32.3\n",
			"app/pins.txt": "urllib3<2\n",
		});

		const loaded = Result.getOrThrow(result);
		expect.soft(loaded.specs.map((spec) => spec.raw)).toEqual(["requests==2.32.3"]);
		expect.soft(settingsOf(loaded.settings)?.constraints).toEqual(["urllib3<2"]);
		expect
			.soft(touched)
			.toEqual(["app/requirements.txt", "app/nested.toml", "app/pins.txt", "app/leaf.txt"]);
	});

	it("reads quoted includes and constraints with spaces after the equals sign", async () => {
		const { result, touched } = await readFromMemory("requirements.txt", {
			"requirements.txt": '--requirement= "base.txt"\n--constraint= "pins.txt"\n',
			"base.txt": '-r= "leaf.txt"\n',
			"leaf.txt": "requests\n",
			"pins.txt": "urllib3<2\n",
		});
		expect.soft(touched).toEqual(["requirements.txt", "base.txt", "pins.txt", "leaf.txt"]);
		expect(settingsOf(Result.getOrThrow(result).settings)?.constraints).toEqual(["urllib3<2"]);
	});

	it.each([
		["unknown table and multiline string", '[example]\nnote = """\n-r docs/example.txt\n"""\n'],
		[
			"comment ending in a backslash",
			'--format="text" # C:\\tools\\\nnote = """\n-r="docs/example.txt"\n# """\n',
		],
		["spaced triple-quoted assignment", '-r= """example.txt"""\n'],
		["non-string TOML value", "-r=123\n"],
	])("does not read includes from unrelated valid TOML (%s)", async (_, content) => {
		const { result, touched } = await readFromMemory("settings.toml", {
			"settings.toml": content,
		});

		expect
			.soft(Result.isFailure(result) && result.failure._tag)
			.toBe("UnrecognizedInputFileError");
		expect.soft(touched).toEqual(["settings.toml"]);
	});

	it("does not follow multiline TOML strings inside a nested included .toml file", async () => {
		const { result, touched } = await readFromMemory("app/requirements.txt", {
			"app/requirements.txt": '-r="nested.toml"\n',
			"app/nested.toml": '[example]\nnote = """\n-r docs/example.txt\n"""\n',
		});

		expect.soft(Result.isFailure(result)).toBe(true);
		expect.soft(touched).toEqual(["app/requirements.txt", "app/nested.toml"]);
		expect.soft(touched).not.toContain("app/docs/example.txt");
	});
});
