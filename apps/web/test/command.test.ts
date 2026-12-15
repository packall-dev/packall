/**
 * Control values, as the command they describe.
 *
 * This is the inverse of the parser, and the two are tested from opposite ends:
 * `packages/cli/test/surface.test.ts` drives the real parser over argv and
 * asserts what the handler receives, and this file asserts the argv the page
 * produces. The defaults below are deliberately written out as literals rather
 * than derived from `descriptors` — derived, they would agree with the
 * descriptors by construction and prove nothing. Stated, they are the same
 * literal table `surface.test.ts` asserts against the parser, so the two files
 * disagreeing is what a drift looks like.
 */

import { Bash } from "just-bash/browser";
import { describe, expect, it } from "vitest";

import { descriptors } from "@packall/cli";
import type { CommandState, FlagKey, FlagValues } from "../src/features/runner/command";
import {
	appliesIn,
	defaultValues,
	displayArgv,
	ecosystemsOf,
	flagEntries,
	flagForBuild,
	isEnabled,
	lockfileModesOf,
	setFlags,
	toArgv,
	toDisplay,
} from "../src/features/runner/command";

const stateOf = (specs: ReadonlyArray<string>, values: Partial<FlagValues> = {}): CommandState => ({
	specs,
	values: { ...defaultValues, ...values },
});

/** The argv a single changed control produces, with the specs left out. */
const argvFor = (values: Partial<FlagValues>): ReadonlyArray<string> => toArgv(stateOf([], values));

/** Declared rather than inferred, so indexing `defaultValues` needs no cast. */
const startingValues: ReadonlyArray<[FlagKey, unknown]> = [
	["ecosystem", undefined],
	["npmFile", undefined],
	["pypiFile", undefined],
	["pypiLockfile", "detect"],
	["config", undefined],
	["printConfig", false],
	["noConfig", false],
	["saveConfig", undefined],
	["experimentalPolicy", undefined],
	["sdist", undefined],
	["prod", undefined],
	["npmLockfile", "detect"],
	["out", "."],
	["layout", undefined],
	["layoutThreshold", undefined],
	["archiveName", undefined],
	["allVersions", false],
	["maxVersions", undefined],
	["includePrerelease", false],
	["optional", undefined],
	["peer", undefined],
	["registryFallback", undefined],
	["npmrc", undefined],
	["rewriteTarballHost", undefined],
	["timeout", undefined],
	["retries", undefined],
	["concurrency", 10],
	["dryRun", false],
	["verify", true],
	["printAbsolutePath", false],
	["json", false],
	["quiet", false],
	["interactive", false],
	["nonInteractive", false],
	["accessible", false],
	["color", true],
	["yes", false],
];

/** Absent means an empty list rather than nothing, for every repeatable flag. */
const startingEmpty: ReadonlyArray<FlagKey> = ["spec", "platform", "forceSpec", "registry"];

describe("defaultValues", () => {
	it.each(startingValues)("starts %s at %s", (key, expected) => {
		expect(defaultValues[key]).toBe(expected);
	});

	it.each(startingEmpty)("starts %s empty", (key) => {
		expect(defaultValues[key]).toEqual([]);
	});

	// For `--force`, absent means "ask", which is
	// neither `--force` nor `--no-force`.
	it("leaves force absent rather than false", () => {
		expect(defaultValues.force).toBeUndefined();
	});

	it("covers every descriptor and nothing else", () => {
		expect(Object.keys(defaultValues).toSorted()).toEqual(
			[
				...Object.keys(descriptors).filter((key) => key !== "file" && key !== "lockfile"),
				"npmFile",
				"pypiFile",
				"npmLockfile",
				"pypiLockfile",
			].toSorted(),
		);
	});
});

describe("toArgv", () => {
	it("is empty for a command nobody has composed yet", () => {
		expect(toArgv(stateOf([]))).toEqual([]);
	});

	it("carries the specs in the order they were typed", () => {
		expect(toArgv(stateOf(["react@18.2.0", "lodash"]))).toEqual(["react@18.2.0", "lodash"]);
	});

	// Positionally, `-name` is read as an option.
	it("keeps option-like names and subcommands in request order", () => {
		expect(toArgv(stateOf(["-name", "react"]))).toEqual(["--spec=-name", "--spec=react"]);
		expect(toArgv(stateOf(["config", "", "lodash"]))).toEqual([
			"--spec=config",
			"--spec=lodash",
		]);
	});

	// The spec input holds a trailing blank while somebody is still typing.
	it("drops empty specs", () => {
		expect(toArgv(stateOf(["react", "", "lodash"]))).toEqual(["react", "lodash"]);
	});

	it("emits nothing for a control still at its default", () => {
		expect(argvFor({ npmLockfile: "detect", out: ".", verify: true })).toEqual([]);
	});

	describe("by flag shape", () => {
		it("Boolean, default off", () => {
			expect(argvFor({ dryRun: true })).toEqual(["--dry-run"]);
		});

		// The reason a default-on boolean cannot just be omitted: leaving
		// `--optional` out is asking for it, so switching it off has to say so.
		it("Boolean, default on, switched off", () => {
			expect(argvFor({ optional: false })).toEqual(["--no-optional"]);
		});

		it("Boolean, three-valued", () => {
			expect(argvFor({ force: true })).toEqual(["--force"]);
			expect(argvFor({ force: false })).toEqual(["--no-force"]);
			expect(argvFor({ force: undefined })).toEqual([]);
		});

		it("Integer", () => {
			expect(argvFor({ timeout: 500 })).toEqual(["--timeout", "500"]);
			expect(argvFor({ maxVersions: 3 })).toEqual(["--max-versions", "3"]);
		});

		it("Text", () => {
			expect(argvFor({ npmFile: "package.json", npmLockfile: "off" })).toEqual([
				"--file",
				"package.json",
				"--lockfile",
				"off",
			]);
		});

		it("Choice", () => {
			expect(argvFor({ layout: "single" })).toEqual(["--layout", "single"]);
		});

		it("Directory", () => {
			expect(argvFor({ out: "./bundles" })).toEqual(["--out", "./bundles"]);
		});

		it("File", () => {
			expect(argvFor({ npmFile: "deps.txt" })).toEqual(["--file", "deps.txt"]);
		});

		// Repeated rather than comma-joined: PowerShell rewrites an unquoted `a,b`.
		it("TextList", () => {
			expect(argvFor({ platform: ["win32", "linux"] })).toEqual([
				"--platform",
				"win32",
				"--platform",
				"linux",
			]);
		});

		it("FileList", () => {
			expect(argvFor({ specFile: ["approved.txt", "extra.txt"] })).toEqual([
				"--spec-file",
				"approved.txt",
				"--spec-file",
				"extra.txt",
			]);
		});

		it("TextList, with a half-typed chip in it", () => {
			expect(argvFor({ forceSpec: ["tsdown", ""] })).toEqual(["--force-spec", "tsdown"]);
		});
	});

	it("keeps the flags in descriptor order, whatever order they were set in", () => {
		expect(toArgv(stateOf(["ms"], { yes: true, out: "./b", layout: "dir" }))).toEqual([
			"ms",
			"--out",
			"./b",
			"--layout",
			"dir",
			"--yes",
		]);
	});
});

describe("toDisplay", () => {
	it("passes the builder's literal arguments through the runner shell", async () => {
		const bash = new Bash({ env: { FAKE: "expanded" } });
		bash.registerCommand({
			name: "packall",
			execute: async (args) => ({ stdout: JSON.stringify(args), stderr: "", exitCode: 0 }),
		});
		const state = stateOf(["react@^19", "@demo/pkg@^1", "pypi:demo>=1"], {
			npmrc: "./$FAKE config",
			out: "./it's $FAKE `echo FAKE`",
			archiveName: 'a"b\\c',
			specFile: ["~/list", "a's $(echo FAKE)", "a\\\\b\\", "a&b", "team’s $FAKE"],
		});
		const result = await bash.exec(toDisplay(state));
		expect(result.stdout).toBe(JSON.stringify(toArgv(state)));
	});

	it("prefixes the tool's own name", () => {
		expect(toDisplay(stateOf(["lodash"]))).toBe("packall lodash");
	});

	// PowerShell reads a leading `@` as the splat operator, so an unquoted scoped
	// spec is a parse error there rather than a command.
	it("quotes a scoped spec", () => {
		expect(toDisplay(stateOf(["@babel/core@^7"]))).toBe('packall "@babel/core@^7"');
	});

	it("quotes a value with a space in it", () => {
		expect(toDisplay(stateOf([], { out: "./my bundles" }))).toBe(
			'packall --out "./my bundles"',
		);
	});

	it("leaves an ordinary spec alone", () => {
		expect(toDisplay(stateOf(["react@18.2.0", "lodash"]))).toBe("packall react@18.2.0 lodash");
	});
});

describe("displayArgv", () => {
	// The terminal echoes commands the page asked for, and they have to read
	// identically to the block above it.
	it("quotes the same way toDisplay does", () => {
		expect(displayArgv(["@types/node", "--out", "./b"])).toBe(
			'packall "@types/node" --out ./b',
		);
	});

	it("is just the tool's name for an empty argv", () => {
		expect(displayArgv([])).toBe("packall");
	});
});

describe("isEnabled", () => {
	it.each([{ printConfig: true }, { saveConfig: "team.json" }])(
		"offers --no-prod without a manifest for %j",
		(values) => {
			expect(isEnabled(descriptors.prod, { ...defaultValues, ...values })).toBe(true);
		},
	);

	it.each(["npm", "pypi"])(
		"requires each lockfile's own manifest with %s as default",
		(ecosystem) => {
			const both = stateOf(["react"], {
				ecosystem,
				npmFile: "package.json",
				npmLockfile: "pnpm",
				pypiFile: "requirements.txt",
				pypiLockfile: "off",
			});
			for (const owner of ["npm", "pypi"] as const) {
				const state = { ...both, values: { ...both.values, [owner + "File"]: undefined } };
				for (const [key, control] of flagEntries) {
					if (control.name !== "lockfile") continue;
					const flag = flagForBuild(control, ecosystem);
					const present = control.ecosystem !== owner;
					expect(isEnabled(flag, state.values)).toBe(present);
					expect(toArgv(state).includes("--" + flag.name)).toBe(present);
					expect(setFlags(state).some((item) => item.key === key)).toBe(present);
				}
			}
		},
	);
	it("enables a flag that depends on nothing", () => {
		expect(isEnabled(descriptors.timeout, defaultValues)).toBe(true);
	});

	// `--max-versions` means nothing without `--all-versions`.
	it("follows a dependency on a particular value", () => {
		expect(isEnabled(descriptors.maxVersions, defaultValues)).toBe(false);
		expect(isEnabled(descriptors.maxVersions, { ...defaultValues, allVersions: true })).toBe(
			true,
		);
	});

	it("follows a dependency on presence alone", () => {
		expect(isEnabled(descriptors.prod, defaultValues)).toBe(false);
		expect(isEnabled(descriptors.prod, { ...defaultValues, npmFile: "package.json" })).toBe(
			true,
		);
	});

	it("follows a dependency on a choice", () => {
		expect(isEnabled(descriptors.archiveName, defaultValues)).toBe(false);
		expect(isEnabled(descriptors.archiveName, { ...defaultValues, layout: "single" })).toBe(
			true,
		);
	});
});

describe("ecosystemsOf", () => {
	it.each([
		["nothing", [], {}, ["npm"]],
		["a bare spec", ["react"], {}, ["npm"]],
		["a prefixed spec", ["pypi:requests==2.32.3"], {}, ["pypi"]],
		["a mixed command", ["react", "pypi:requests==2.32.3"], {}, ["npm", "pypi"]],
		["a bare spec under --ecosystem", ["requests==2.32.3"], { ecosystem: "pypi" }, ["pypi"]],
		["npm's prefix under --ecosystem pypi", ["npm:react"], { ecosystem: "pypi" }, ["npm"]],
		["--file alone", [], { ecosystem: "pypi", pypiFile: "pyproject.toml" }, ["pypi"]],
		[
			"--file beside a prefixed spec",
			["pypi:requests"],
			{ npmFile: "package.json" },
			["pypi", "npm"],
		],
	] as const)("reads %s as the run does", (_case, specs, values, expected) => {
		expect([...(ecosystemsOf(stateOf(specs, values)) ?? [])]).toEqual(expected);
	});

	it("cannot tell while a spec file is given", () => {
		expect(ecosystemsOf(stateOf(["react"], { specFile: ["specs.txt"] }))).toBeUndefined();
	});
});

describe("appliesIn", () => {
	it.each([
		["--python", descriptors.python, ["react"], false],
		["--python", descriptors.python, ["react", "pypi:requests"], true],
		["--no-sdist", descriptors.sdist, ["npm:react"], false],
		["--optional", descriptors.optional, ["pypi:requests"], false],
		["--optional", descriptors.optional, ["react"], true],
		["--timeout", descriptors.timeout, ["pypi:requests"], true],
	] as const)("decides whether %s acts for %j", (_flag, descriptor, specs, expected) => {
		expect(appliesIn(descriptor, ecosystemsOf(stateOf(specs)))).toBe(expected);
	});

	it("soft-disables nothing when the form cannot tell", () => {
		expect(appliesIn(descriptors.python, undefined)).toBe(true);
	});

	it("keeps a flag that does nothing in the command", () => {
		const state = stateOf(["react"], { python: ["3.12"], sdist: false });

		expect.soft(appliesIn(descriptors.python, ecosystemsOf(state))).toBe(false);
		expect.soft(toArgv(state)).toEqual(["react", "--pypi:python", "3.12", "--no-pypi:sdist"]);
		expect(setFlags(state).map(({ label }) => label)).toEqual([
			"--pypi:python 3.12",
			"--no-pypi:sdist",
		]);
	});
});

describe("lockfileModesOf", () => {
	it.each([
		[undefined, ["detect", "off", "npm", "pnpm", "bun"]],
		["npm", ["detect", "off", "npm", "pnpm", "bun"]],
		["pypi", ["detect", "off", "pylock", "uv"]],
	] as const)("offers the modes --ecosystem %s reads", (ecosystem, expected) => {
		expect(lockfileModesOf(ecosystem)).toEqual(expected);
	});
});
