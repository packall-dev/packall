import { resolve } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { Command } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bundleCommand, descriptors, flagDescriptors } from "@packall/cli";
import type { BundleCommand } from "@packall/host/cli";
import type { Npmrc } from "@packall/npm/command";
import { npmbCommand } from "@packall/npm/command";
import type { Transport } from "@packall/plugin";

type Parsed = Record<string, unknown>;

/** A command the package ships, which needs the services npm's plugin does. */
type Shipped = BundleCommand<Npmrc | Transport>;

/**
 * Runs the real parser over `argv` and returns what the handler would receive.
 * The command is the shipped one with its handler swapped, so its flag set is
 * the one that ships.
 */
const parse = (argv: ReadonlyArray<string>, shipped: Shipped = bundleCommand): Promise<Parsed> =>
	Effect.gen(function* () {
		let captured: Parsed | undefined;

		const command = Command.withHandler(shipped, (parsed: Parsed) =>
			Effect.sync(() => {
				captured = parsed;
			}),
		);

		yield* Command.runWith(command, { version: "test" })(argv);

		if (captured === undefined) throw new Error("the handler never ran");
		return captured;
	}).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

/** A flag's value after parsing `argv`, with `Option` unwrapped for readability. */
const valueOf = async (argv: ReadonlyArray<string>, key: string): Promise<unknown> => {
	const parsed = await parse(argv);
	const value =
		parsed[key] ??
		(typeof parsed.settings === "object" && parsed.settings !== null
			? Reflect.get(parsed.settings, key)
			: undefined);
	return Option.isOption(value) ? Option.getOrUndefined(value) : value;
};

it("publishes the actual settings and configuration spellings", async () => {
	const names = flagDescriptors.map((flag) => flag.name);
	expect(new Set(names).size).toBe(names.length);
	const parsed = await parse([
		"--experimental-policy",
		"warn",
		"--pypi:python",
		"3.12",
		"--config",
		"chosen.json",
		"--npm:peer",
	]);
	const qualified = Object.keys(parsed.settings ?? {}).filter((key) => key.includes(":"));
	expect(names.filter((name) => name.includes(":")).toSorted()).toEqual(qualified.toSorted());
	expect(names).toEqual(
		expect.arrayContaining([
			"config",
			"no-config",
			"print-config",
			"save-config",
			"experimental-policy",
			"pypi:python",
			"npm:peer",
			"pypi:file",
			"npm:lockfile",
		]),
	);
	expect(descriptors.python.name).toBe("python");
	expect(names).not.toContain(descriptors.python.name);
	expect(parsed.experimentalPolicy).toEqual(Option.some("warn"));
});

describe("command surface — defaults", () => {
	// Configurable fields stay absent until the host has merged the file layers.
	it.each([
		["prod", undefined],
		["lockfile", undefined],
		["out", "."],
		["allVersions", false],
		["includePrerelease", false],
		["optional", undefined],
		["peer", undefined],
		["sdist", undefined],
		["registryFallback", undefined],
		["rewriteTarballHost", undefined],
		["timeout", undefined],
		["retries", undefined],
		["concurrency", undefined],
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
		["experimentalStrict", false],
	])("%s defaults to %s", async (key, expected) => {
		expect(await valueOf(["ms"], key)).toBe(expected);
	});

	/**
	 * `withDefault` short-circuits the primitive, so the default `.` reaches the
	 * handler unresolved while a value that was actually typed is resolved to an
	 * absolute path first.
	 *
	 * That asymmetry is load-bearing rather than incidental: `relativeToCwd`
	 * passes a relative path straight through, so the default renders as `.` and
	 * `--out ./temp` renders back to `./temp`. Both echo the way they were typed,
	 * by two different routes.
	 */
	it("resolves --out only when it is given", async () => {
		expect(await valueOf(["ms"], "out")).toBe(".");
		expect(await valueOf(["ms", "--out", "."], "out")).toBe(process.cwd());
	});

	it.each([
		["layout", undefined],
		["layoutThreshold", undefined],
		["archiveName", undefined],
		["maxVersions", undefined],
		["force", undefined],
		["ecosystem", undefined],
	])("%s is absent unless given", async (key, expected) => {
		expect(await valueOf(["ms"], key)).toBe(expected);
	});

	it.each([["platform"], ["forceSpec"], ["spec"], ["specFile"], ["registry"], ["experimental"]])(
		"%s collects into an empty list",
		async (key) => {
			expect(await valueOf(["ms"], key)).toEqual([]);
		},
	);
});

describe("command surface — aliases", () => {
	// Short forms are muscle memory; losing one silently is a bad day for
	// somebody's shell history.
	it.each([
		["-f", "file", "package.json"],
		["-o", "out", undefined],
		["-r", "registry", "https://example.com/"],
		["-c", "concurrency", "4"],
		["-e", "ecosystem", "npm"],
		["-s", "spec", "react"],
	])("%s is short for --%s", async (alias, key, argument) => {
		const argv = argument === undefined ? ["ms", alias, "."] : ["ms", alias, argument];
		const parsed = await parse(argv);
		expect(parsed[key]).toBeDefined();
	});

	it.each([
		["-q", "quiet"],
		["-i", "interactive"],
		["-y", "yes"],
	])("%s is short for --%s", async (alias, key) => {
		expect(await valueOf(["ms", alias], key)).toBe(true);
	});

	it("--specs-file is a second name for --spec-file", async () => {
		expect(
			await valueOf(
				["--spec-file", "package.json", "--specs-file", "tsconfig.json"],
				"specFile",
			),
		).toEqual([resolve("package.json"), resolve("tsconfig.json")]);
	});
});

describe("command surface — negation", () => {
	// The defaults that are on, and therefore the ones that need a way off.
	it.each([
		["--no-optional", "optional"],
		["--no-peer", "peer"],
		["--no-sdist", "sdist"],
		["--no-verify", "verify"],
	])("%s turns off --%s", async (negated, key) => {
		expect(await valueOf(["ms", negated], key)).toBe(false);
	});

	// `--force` is deliberately three-valued: absent means "ask per file", which
	// is not the same as `--no-force` meaning "refuse".
	it("distinguishes --force, --no-force and neither", async () => {
		expect(await valueOf(["ms"], "force")).toBe(undefined);
		expect(await valueOf(["ms", "--force"], "force")).toBe(true);
		expect(await valueOf(["ms", "--no-force"], "force")).toBe(false);
	});
});

describe("command surface — values", () => {
	it("takes variadic specs", async () => {
		expect((await parse(["react@18.2.0", "lodash"])).specs).toEqual(["react@18.2.0", "lodash"]);
	});

	it.each(["npm", "pypi"])("accepts %s as the ecosystem", async (ecosystem) => {
		expect(await valueOf(["ms", "--ecosystem", ecosystem], "ecosystem")).toBe(ecosystem);
	});

	it("rejects an ecosystem it does not know", async () => {
		await expect(parse(["ms", "--ecosystem", "maven"])).rejects.toThrow("Help requested");
	});

	it.each(["per-spec", "single", "dir"])("accepts each layout", async (layout) => {
		expect(await valueOf(["ms", "--layout", layout], "layout")).toBe(layout);
	});

	it("rejects a layout that is not one of the three", async () => {
		// Effect's CLI answers an unusable value by printing the help document,
		// so that — rather than a validation message — is what surfaces.
		await expect(parse(["ms", "--layout", "nonsense"])).rejects.toThrow("Help requested");
	});

	// The flag name and the parsed key differ wherever a flag is kebab-cased,
	// so both are given rather than one being derived from the other.
	it.each([
		["--timeout", "timeout", "500", 500],
		["--max-versions", "maxVersions", "3", 3],
		["--retries", "retries", "7", 7],
		["--concurrency", "concurrency", "2", 2],
		["--layout-threshold", "layoutThreshold", "0", 0],
	])("parses %s as a number", async (flag, key, given, expected) => {
		expect(await valueOf(["ms", flag, given], key)).toBe(expected);
	});

	// Repeatable, and each occurrence may itself list several targets — see the
	// note in `flags.ts` about how PowerShell delivers `--platform win32,linux`.
	it("collects repeated --platform occurrences", async () => {
		expect(
			await valueOf(["ms", "--platform", "win32", "--platform", "linux"], "platform"),
		).toEqual(["win32", "linux"]);
	});

	it("collects repeated --spec occurrences, apart from the positional specs", async () => {
		const parsed = await parse(["ms", "--spec", "react@18.2.0", "--spec=-dash-name"]);
		expect(parsed["spec"]).toEqual(["react@18.2.0", "-dash-name"]);
		expect(parsed["specs"]).toEqual(["ms"]);
	});

	it("collects repeated --force-spec occurrences", async () => {
		expect(
			await valueOf(["ms", "--force-spec", "tsdown", "--force-spec", "esbuild"], "forceSpec"),
		).toEqual(["tsdown", "esbuild"]);
	});
});

/** What `--help` prints, which the framework sends through `Console`. */
const helpOf = async (command: Shipped): Promise<string> => {
	const lines: Array<string> = [];
	const capturing: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
	});

	// The handler never runs for `--help`, and without it the command needs
	// none of the run's services.
	const inert = Command.withHandler(command, () => Effect.void);

	await Command.runWith(inert, { version: "test" })(["--help"]).pipe(
		// `--help` ends the run as a failure the caller turns into an exit code.
		Effect.ignore,
		Effect.provideService(Console.Console, capturing),
		Effect.provide(NodeServices.layer),
		Effect.runPromise,
	);
	return lines.join("\n");
};

describe("command surface — per command", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it.each([
		["packall", bundleCommand],
		["npmb", npmbCommand],
	])("%s --help names %s", async (name, command) => {
		expect(await helpOf(command)).toContain(`${name} [flags]`);
	});

	it("packall offers --ecosystem and npmb does not", async () => {
		expect.soft(await helpOf(bundleCommand)).toContain("--ecosystem");
		expect.soft(await helpOf(npmbCommand)).not.toContain("--ecosystem");
	});

	it("keeps both specs in the --force-spec help example out of the bundle inputs", async () => {
		const example = "--force-spec npm:react --force-spec pypi:requests==2.32.3";
		expect(await helpOf(bundleCommand)).toContain(example);
		const parsed = await parse(["ms", ...example.split(" ")]);
		expect(parsed["forceSpec"]).toEqual(["npm:react", "pypi:requests==2.32.3"]);
		expect(parsed["specs"]).toEqual(["ms"]);
	});

	it.each([
		["packall", bundleCommand],
		["npmb", npmbCommand],
	])("%s --help prints the long alias with two dashes", async (_name, command) => {
		expect(await helpOf(command)).toContain("--spec-file, --specs-file");
	});

	// A fixed command has one ecosystem, so even its own id is not a flag value.
	// The framework names the flag, prints the help and fails with this.
	it.each(["-e", "--ecosystem"])("npmb rejects %s", async (flag) => {
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});

		await expect(parse(["ms", flag, "npm"], npmbCommand)).rejects.toThrow("Help requested");
		await expect(parse(["ms", flag, "npm"])).resolves.toBeDefined();
	});

	it("collects every --experimental, and npmb takes none", async () => {
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		const argv = ["ms", "--experimental", "pypi", "--experimental", "other"];

		expect.soft((await parse(argv))["experimental"]).toEqual(["pypi", "other"]);
		await expect(parse(argv, npmbCommand)).rejects.toThrow("Help requested");
	});
});
