import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { describe, expect, it } from "vitest";

import type {
	BackendRun,
	BundleCommandInput,
	EcosystemHelp,
	FlagDescriptor,
	FlagValue,
} from "@packall/cli-core";
import {
	definePlugin,
	descriptorsFor,
	flagArguments,
	FlagGroup,
	makeBundleCommand,
	namedEcosystem,
	usedEcosystems,
} from "@packall/cli-core";
import type { Ecosystem } from "@packall/core";
import { Registry, RegistryUnreachableError } from "@packall/core";
import { NpmEcosystem } from "@packall/npm";
import { npmDescriptors } from "@packall/npm/command";
import { printedBy } from "./printed-by.js";

/** What each plugin was asked, and with which of its own flags. */
type Calls = {
	readonly flags: Array<Readonly<Record<string, unknown>>>;
	readonly preflights: Array<number>;
	/** The `--registry` values each backend was built with. */
	readonly registries: Array<ReadonlyArray<string>>;
	backends: number;
};

/** A registry that publishes `x@1.0.0` and nothing else, with no dependencies. */
const layerRegistry = Layer.succeed(Registry)({
	kind: "fake",
	candidates: () => ["https://registry.example"],
	preflight: Effect.void,
	packument: (name) =>
		name === "x"
			? Effect.succeed({
					name,
					distTags: { latest: "1.0.0" },
					versions: {
						"1.0.0": {
							name,
							version: "1.0.0",
							edges: [],
							metadata: {},
							dists: [
								{
									tarball: "https://registry.example/x/-/x-1.0.0.tgz",
									filename: "x-1.0.0.tgz",
									hashes: [],
								},
							],
						},
					},
				})
			: Effect.fail(
					new RegistryUnreachableError(
						"https://registry.example",
						"it publishes x alone",
					),
				),
	metadata: () => Effect.succeed({ _tag: "Read", edges: [] }),
	download: () => Effect.succeed(new Uint8Array()),
});

const leftDescriptors = {
	alpha: {
		name: "alpha",
		description: "Follow alpha edges",
		group: FlagGroup.Selection,
		type: { _tag: "Boolean", default: true },
		ecosystem: "left",
	},
} as const;

const rightDescriptors = {
	depth: {
		name: "depth",
		metavar: "N",
		description: "How deep to walk",
		group: FlagGroup.Selection,
		type: { _tag: "Integer", default: undefined },
		ecosystem: "right",
	},
	mirror: {
		name: "mirror",
		metavar: "URL",
		description: "Where right fetches from",
		group: FlagGroup.Registry,
		type: { _tag: "TextList" },
		ecosystem: "right",
	},
} as const;

/** Help no shipped ecosystem gives, so a test can tell whose text a command prints. */
const helpOf = (name: string): EcosystemHelp => ({
	name,
	specs: [`${name}-kit`, `${name}-kit==2.0`],
	package: `${name}-core`,
	manifest: `${name}.toml`,
	lockfileFormats: [`${name}lock`],
	prod: `skip ${name} extras`,
});

/**
 * npm's rules under another id, so a run can tell two ecosystems apart by
 * the prefix of a spec and by what it prints.
 */
const ecosystemNamed = (id: string): Ecosystem =>
	Object.create(new NpmEcosystem(), { id: { value: id, enumerable: true } });

/**
 * Two plugins that record what they are handed. Both resolve with npm's
 * rules against `layerRegistry`, since no test here depends on the rules.
 */
const plugins = () => {
	const left: Calls = { flags: [], preflights: [], registries: [], backends: 0 };
	const right: Calls = { flags: [], preflights: [], registries: [], backends: 0 };
	const backendOf =
		(calls: Calls) =>
		({ registries }: BackendRun) =>
			Effect.sync(() => {
				calls.backends += 1;
				calls.registries.push(registries);
				return { layer: layerRegistry, warnings: [] };
			});

	const input = {
		name: "both",
		default: "left",
		ecosystems: [
			definePlugin({
				id: "left",
				descriptors: leftDescriptors,
				help: helpOf("left"),
				ecosystem: ({ flags }) => {
					left.flags.push({ alpha: flags.alpha });
					return ecosystemNamed("left");
				},
				preflightTimeoutMs: (requestTimeoutMs) => {
					left.preflights.push(requestTimeoutMs);
					return requestTimeoutMs;
				},
				backend: backendOf(left),
			}),
			definePlugin({
				id: "right",
				descriptors: rightDescriptors,
				help: helpOf("right"),
				ecosystem: ({ flags }) => {
					right.flags.push({
						depth: Option.getOrUndefined(flags.depth),
						mirror: flags.mirror,
					});
					return ecosystemNamed("right");
				},
				preflightTimeoutMs: (requestTimeoutMs) => {
					right.preflights.push(requestTimeoutMs);
					return requestTimeoutMs;
				},
				backend: backendOf(right),
			}),
		],
	} as const satisfies BundleCommandInput;

	return { input, left, right };
};

/** Runs the command `input` builds, whose plugins need nothing from the host. */
const runWith = (input: BundleCommandInput, argv: ReadonlyArray<string>): Promise<string> =>
	printedBy(makeBundleCommand(input), argv, Layer.empty);

/** The flag names of `help`, in the order it lists them. */
const flagOrder = (help: string): ReadonlyArray<string> =>
	[...help.matchAll(/^ {2}--([a-z-]+)/gm)].flatMap(([, name]) => name ?? []);

describe("a command built from two plugins", () => {
	it("offers both ids under --ecosystem, and marks the default", async () => {
		const help = await runWith(plugins().input, ["--help"]);

		expect.soft(help).toContain("left (default), right");
		expect.soft(help).toContain("(choices: left, right)");
	});

	it("lists each plugin's flags with the shared ones of their group", async () => {
		const order = flagOrder(await runWith(plugins().input, ["--help"]));

		expect
			.soft(order.slice(order.indexOf("include-prerelease"), order.indexOf("platform") + 1))
			.toEqual(["include-prerelease", "alpha", "depth", "platform"]);
		expect
			.soft(order.slice(order.indexOf("registry-fallback"), order.indexOf("timeout") + 1))
			.toEqual(["registry-fallback", "mirror", "timeout"]);
	});

	it("names every ecosystem where its help names one", async () => {
		const help = await runWith(plugins().input, ["--help"]);

		expect.soft(help).toContain("Bundle left and right packages");
		expect.soft(help).toContain("Packages to bundle: left-kit, left-kit==2.0");
		expect.soft(help).toContain("as in left:left-core or right:right-core");
		expect
			.soft(help)
			.toContain("Supported inputs include a left.toml, a right.toml or a lockfile");
		expect
			.soft(help)
			.toContain(
				"With --file <left.toml>, skip left extras · With --file <right.toml>, skip right extras",
			);
		expect.soft(help).toContain("With --file <left.toml|right.toml>: detect");
		expect.soft(help).toContain("leftlock or rightlock requires that one");
	});

	it("hands each plugin the flags it owns", async () => {
		const { input, left, right } = plugins();
		await runWith(input, ["--no-alpha", "--depth", "3", "--mirror", "https://a.example"]);

		expect.soft(left.flags.at(0)).toEqual({ alpha: false });
		expect.soft(right.flags.at(0)).toEqual({ depth: 3, mirror: ["https://a.example"] });
	});

	it("leaves a flag nobody typed at its descriptor's default", async () => {
		const { input, left, right } = plugins();
		await runWith(input, []);

		expect.soft(left.flags.at(0)).toEqual({ alpha: true });
		expect.soft(right.flags.at(0)).toEqual({ depth: undefined, mirror: [] });
	});

	it.each([
		[[], "left"],
		[["--ecosystem", "right"], "right"],
		[["-e", "left"], "left"],
	] as const)("with %j, runs against the registry of %s", async (argv, expected) => {
		const { input, left, right } = plugins();
		await runWith(input, [...argv, "x", "--dry-run", "--timeout", "1234"]);

		expect.soft(left.preflights).toEqual(expected === "left" ? [1234] : []);
		expect.soft(right.preflights).toEqual(expected === "right" ? [1234] : []);
		expect.soft(left.backends).toBe(expected === "left" ? 1 : 0);
		expect.soft(right.backends).toBe(expected === "right" ? 1 : 0);
	});

	it.each([
		[["x", "--dry-run"], "both x@latest"],
		[["x", "--dry-run", "--ecosystem", "left"], "both x@latest"],
		[["x", "--dry-run", "--ecosystem", "right"], "both --ecosystem right x@latest"],
	] as const)("%j prints %s to reproduce the run", async (argv, expected) => {
		const printed = await runWith(plugins().input, argv);

		expect(printed.split("\n").map((line) => line.trim())).toContain(expected);
	});

	it.each([
		[
			undefined,
			["x", "--dry-run", "--ecosystem", "right"],
			["both --ecosystem right x@latest"],
		],
		[
			"other",
			["x", "--dry-run", "--ecosystem", "right"],
			["both --ecosystem right x@latest", "other --ecosystem right x@latest"],
		],
		// The companion's default need not be this command's, so its line
		// names the ecosystem where the typed one has no need to.
		["other", ["x", "--dry-run"], ["both x@latest", "other --ecosystem left x@latest"]],
	] as const)("with companion %s, %j prints %j", async (companion, argv, expected) => {
		const printed = await runWith({ ...plugins().input, companion }, argv);

		expect(
			printed
				.split("\n")
				.map((line) => line.trim())
				.filter((line) => line.endsWith("x@latest")),
		).toEqual(expected);
	});

	it.each([
		[
			[],
			"left",
			["https://a.example", "@s=https://b.example"],
			"right:https://c.example",
			"right",
		],
		[
			["-e", "right"],
			"right",
			["https://a.example", "https://c.example"],
			"left:@s=https://b.example",
			"left",
		],
	] as const)(
		"with %j, hands %s the --registry values that are its own",
		async (argv, id, own, unused, absent) => {
			const { input, left, right } = plugins();
			const typed = [
				"https://a.example",
				"left:@s=https://b.example",
				"right:https://c.example",
			];
			const printed = await runWith(input, [
				...argv,
				"x",
				"--dry-run",
				...typed.flatMap((value) => ["-r", value]),
			]);
			const [primary, other] = id === "left" ? [left, right] : [right, left];

			expect.soft(primary.registries).toEqual([own]);
			expect.soft(other.registries).toEqual([]);
			expect
				.soft(printed)
				.toContain(
					`warning: --registry ${unused} is not used: this run bundles no ${absent} package.`,
				);
		},
	);

	it.each([
		[["left:x", "x"], "resolved 1 package", "both x@latest", ["x → 1.0.0"]],
		[
			["right:x", "x"],
			"resolved 2 packages",
			'both "right:x@latest" x@latest',
			["right:x → 1.0.0", "x → 1.0.0"],
		],
	] as const)("reads %j by each spec's prefix", async (specs, resolved, echoed, roots) => {
		const printed = await runWith(plugins().input, [...specs, "--dry-run"]);
		const lines = printed.split("\n").map((line) => line.trim());

		expect.soft(printed).toContain(resolved);
		expect.soft(lines).toContain(echoed);
		expect.soft(lines.flatMap((line) => line.match(/^.+ → [0-9.]+/) ?? [])).toEqual(roots);
	});
});

describe("a command built from one plugin", () => {
	const fixed = () => {
		const { input, right } = plugins();
		const [, plugin] = input.ecosystems;
		return { input: { name: "rightb", ecosystems: [plugin] } as const, right };
	};

	it("has that plugin's flags and no --ecosystem", async () => {
		const order = flagOrder(await runWith(fixed().input, ["--help"]));

		expect.soft(order).not.toContain("ecosystem");
		expect.soft(order).not.toContain("alpha");
		expect.soft(order).toContain("depth");
	});

	it("suggests its own package and manifest", async () => {
		const printed = await runWith(fixed().input, []);
		expect(printed).toContain("rightb right-core");
		expect(printed).toContain("rightb --file right.toml");
	});

	it.each([
		[[], false],
		[["--preview", "--strict-preview"], true],
	] as const)(
		"keeps experimental keys local to the fixed plugin with %j",
		async (argv, enabled) => {
			const preview = {
				...leftDescriptors.alpha,
				name: "preview",
				type: { _tag: "Boolean", default: false },
			} as const;
			const seen: Calls["flags"] = [];
			const plugin = definePlugin({
				...plugins().input.ecosystems[0],
				descriptors: {
					experimental: preview,
					experimentalStrict: { ...preview, name: "strict-preview" },
				},
				ecosystem: ({ flags, config }) => {
					seen.push({
						...flags,
						host: config.experimental,
						strict: config.experimentalStrict,
					});
					return ecosystemNamed("left");
				},
			});
			const printed = await runWith({ name: "leftb", ecosystems: [plugin] }, [
				...argv,
				"x",
				"--dry-run",
				"--json",
			]);

			expect(seen[0]).toStrictEqual({
				experimental: enabled,
				experimentalStrict: enabled,
				host: undefined,
				strict: undefined,
			});
			expect(JSON.parse(printed)).toMatchObject({ experimental: [], warnings: [] });
		},
	);

	it("prints that plugin's description, example specs and file names", async () => {
		const help = await runWith(fixed().input, ["--help"]);

		expect.soft(help).toContain("Bundle right packages with their dependencies");
		expect.soft(help).toContain("Packages to bundle: right-kit, right-kit==2.0 (optional)");
		expect.soft(help).toContain("Supported inputs include a right.toml or a lockfile");
		expect.soft(help).toContain("With --file <right.toml>, skip right extras");
		expect
			.soft(help)
			.toContain(
				"With --file <right.toml>: detect looks beside the manifest and in parent directories (default) · off never does · rightlock requires that one · or pass a path",
			);
		expect.soft(help).not.toMatch(/Bundle npm|package\.json|devDependencies|lodash|--npmrc/);
	});

	it("has none of npm's flags, and fails on one as on any flag it does not have", async () => {
		const order = flagOrder(await runWith(fixed().input, ["--help"]));
		const printed = await runWith(fixed().input, ["x", "--dry-run", "--npmrc", "./.npmrc"]);

		expect.soft(order).not.toContain("npmrc");
		expect.soft(order).not.toContain("rewrite-tarball-host");
		expect.soft(printed).toContain("Unrecognized flag: --npmrc");
		expect.soft(printed).not.toContain("x@latest");
	});

	it("names that plugin's files when --file is none of them", async () => {
		const printed = await runWith(fixed().input, ["--file", import.meta.filename]);

		expect(printed).toContain("--file reads a right.toml or a lockfile, and");
	});
});

describe("a command whose plugins need different host services", () => {
	class LeftHost extends Context.Service<LeftHost, { readonly registry: string }>()(
		"test/LeftHost",
	) {}
	class RightHost extends Context.Service<RightHost, { readonly registry: string }>()(
		"test/RightHost",
	) {}

	const pluginOf = <Self, Id extends string>(
		id: Id,
		host: Context.Service<Self, { readonly registry: string }>,
		seen: Array<string>,
	) =>
		definePlugin({
			id,
			descriptors: {},
			help: helpOf(id),
			ecosystem: () => ecosystemNamed(id),
			preflightTimeoutMs: (requestTimeoutMs) => requestTimeoutMs,
			backend: () =>
				Effect.gen(function* () {
					seen.push((yield* host).registry);
					return { layer: layerRegistry, warnings: [] };
				}),
		});

	it("requires every one of them, and reaches the one its run needs", async () => {
		const seen: Array<string> = [];
		const command = makeBundleCommand({
			name: "both",
			default: "left",
			ecosystems: [pluginOf("left", LeftHost, seen), pluginOf("right", RightHost, seen)],
		});

		await printedBy(
			command,
			["x", "--dry-run", "--ecosystem", "right"],
			Layer.mergeAll(
				Layer.succeed(LeftHost)({ registry: "left's" }),
				Layer.succeed(RightHost)({ registry: "right's" }),
			),
		);

		expect(seen).toEqual(["right's"]);
	});
});

describe("descriptorsFor", () => {
	it("refuses a default that names no plugin", () => {
		const { input } = plugins();

		expect(() => descriptorsFor({ ...input, default: "middle" })).toThrow(
			'both has no ecosystem "middle" to default to',
		);
	});

	it.each([
		["a shared flag", { platform: { ...leftDescriptors.alpha, name: "platforms" } }],
		["another flag's name", { other: { ...leftDescriptors.alpha, name: "platform" } }],
	])("refuses a plugin flag that takes the place of %s", (_case, descriptors) => {
		const { input } = plugins();
		const [left] = input.ecosystems;

		expect(() =>
			descriptorsFor({ name: "one", ecosystems: [{ ...left, descriptors }] }),
		).toThrow("two flags");
	});

	it.each([
		["the positional specs", { specs: rightDescriptors.depth }],
		["the ecosystem a fixed command sets", { ecosystem: rightDescriptors.depth }],
		["the --ecosystem flag", { depth: { ...rightDescriptors.depth, name: "ecosystem" } }],
	])("refuses a plugin flag that takes the place of %s", (_case, descriptors) => {
		const { input } = plugins();
		const [, right] = input.ecosystems;

		expect(() =>
			descriptorsFor({ name: "one", ecosystems: [{ ...right, descriptors }] }),
		).toThrow("for itself");
	});

	it("lists a plugin's flag after the last of its group when the group has no anchor", () => {
		const { input } = plugins();
		const [left] = input.ecosystems;
		const descriptors = { verbose: { ...leftDescriptors.alpha, group: FlagGroup.Other } };
		const keys = Object.keys(
			descriptorsFor({ name: "one", ecosystems: [{ ...left, descriptors }] }),
		);

		expect(keys.slice(-2)).toEqual(["yes", "verbose"]);
	});

	it("refuses a flag two plugins both declare", () => {
		const { input } = plugins();
		const [left, right] = input.ecosystems;
		const clashing = { ...right, descriptors: { alpha: rightDescriptors.depth } };

		expect(() =>
			descriptorsFor({ name: "both", default: "left", ecosystems: [left, clashing] }),
		).toThrow("two flags");
	});
});

describe("usedEcosystems", () => {
	const { input } = plugins();
	const [left] = input.ecosystems;
	const fixed = { name: "one", ecosystems: [left] } as const satisfies BundleCommandInput;

	it.each([
		["a bare spec", input, undefined, ["x"], false, ["left"]],
		["a bare spec under --ecosystem", input, "right", ["x"], false, ["right"]],
		["a prefixed spec alone", input, undefined, ["right:x"], false, ["right"]],
		["a mixed run", input, undefined, ["x", "right:x"], false, ["left", "right"]],
		["no spec", input, "right", [], false, ["right"]],
		["a lockfile and a prefixed spec", input, undefined, ["right:x"], true, ["right", "left"]],
		[
			"another ecosystem's prefix under a fixed command",
			fixed,
			undefined,
			["right:x"],
			false,
			["left"],
		],
	] as const)("reads %s", (_case, command, chosen, specs, readsLockfile, expected) => {
		const named = specs.map((spec) => namedEcosystem(command, spec));

		expect([
			...usedEcosystems(command, Option.fromUndefinedOr(chosen), named, readsLockfile),
		]).toEqual(expected);
	});
});

describe("FlagValue", () => {
	// A default typed wider than one value parses to either shape, and
	// `flagFor` picks by the value it finds. Compiling is the assertion.
	it("is the value or an Option when the default's type allows both", () => {
		type Widened = FlagValue<Extract<FlagDescriptor["type"], { readonly _tag: "Boolean" }>>;
		const plain: Widened = true;
		const optional: Widened = Option.some(false);

		expect([plain, Option.getOrUndefined(optional)]).toEqual([true, false]);
	});
});

describe("flagArguments", () => {
	const descriptors = { ...leftDescriptors, ...rightDescriptors };

	it("writes nothing for flags left at their defaults", () => {
		expect(
			flagArguments(descriptors, { alpha: true, depth: Option.none(), mirror: [] }),
		).toEqual([]);
	});

	it("writes npm's flags as --no-optional and --no-peer", () => {
		expect(flagArguments(npmDescriptors, { optional: false, peer: false })).toEqual([
			"--no-optional",
			"--no-peer",
		]);
	});

	it("keeps each changed flag value unquoted until the whole command is checked", () => {
		expect(
			flagArguments(descriptors, {
				alpha: false,
				depth: Option.some(3),
				mirror: ["https://a.example", "https://b.example/a b"],
			}),
		).toEqual([
			"--no-alpha",
			"--depth",
			"3",
			"--mirror",
			"https://a.example",
			"--mirror",
			"https://b.example/a b",
		]);
	});
});
