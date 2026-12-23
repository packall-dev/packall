import { mkdir, mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { Command, Argument } from "effect/cli";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vitest";

import type { Ecosystem } from "@packall/core";
import { RegistryUnreachableError } from "@packall/core";
import type { Registry } from "@packall/core";
import { Host } from "@packall/host";
import type {
	BundleCommandInput,
	EcosystemHelp,
	FlagDescriptor,
	FlagDescriptors,
	FlagValue,
} from "@packall/host/cli";
import {
	defaultPlugin,
	definePlugin,
	descriptorsFor,
	flagArguments,
	flagFor,
	flagsOf,
	makeBundleCommand,
	namedEcosystem,
	usedEcosystems,
} from "@packall/host/cli";
import { NpmEcosystem } from "@packall/npm";
import { npmDescriptors } from "@packall/npm/command";
import { Plugin, Setting } from "@packall/plugin";
import { key, printedBy, streamsOf } from "./printed-by.js";

/** What each plugin was asked, and with which of its own flags. */
type Calls = {
	readonly flags: Array<Readonly<Record<string, unknown>>>;
	readonly preflights: Array<number>;
	/** The `--registry` values each backend was built with. */
	readonly registries: Array<ReadonlyArray<string>>;
	backends: number;
};

/** A registry that publishes `x@1.0.0` and nothing else, with no dependencies. */
const registry: Registry.Service = {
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
};

const leftDescriptors = {
	alpha: {
		name: "alpha",
		description: "Follow alpha edges",
		group: Setting.Group.Selection,
		type: { _tag: "Boolean", default: true },
		ecosystem: "left",
	},
} as const;

const rightDescriptors = {
	depth: {
		name: "depth",
		metavar: "N",
		description: "How deep to walk",
		group: Setting.Group.Selection,
		type: { _tag: "Integer", default: undefined },
		ecosystem: "right",
	},
	mirror: {
		name: "mirror",
		metavar: "URL",
		description: "Where right fetches from",
		group: Setting.Group.Registry,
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
 * rules against `registry`, since no test here depends on the rules.
 */
const plugins = (preview = false, leftRules = () => ecosystemNamed("left")) => {
	const left: Calls = { flags: [], preflights: [], registries: [], backends: 0 };
	const right: Calls = { flags: [], preflights: [], registries: [], backends: 0 };
	const backendOf = (calls: Calls, registries: readonly string[]) => {
		calls.backends++;
		calls.registries.push(registries);
		return Effect.succeed(registry);
	};
	const registries = Setting.Array(Setting.String).pipe(Setting.withDefault([]));
	const details = { version: "1.0.0", description: "A test registry" };

	const input = {
		name: "both",
		toolVersion: "1.0.0",
		default: "left",
		ecosystems: [
			definePlugin({
				id: "left",
				descriptors: leftDescriptors,
				help: helpOf("left"),
				registrySetting: "registries",
				plugin: Plugin.make({
					...details,
					id: "left",
					settings: {
						registries,
						alpha: Setting.Boolean.pipe(Setting.withDefault(true)),
					},
					rules: ({ settings }) => {
						left.flags.push({ alpha: settings.alpha });
						return leftRules();
					},
					registry: ({ settings }) => backendOf(left, settings.registries),
				}),
				preflightTimeoutMs: (requestTimeoutMs) => {
					left.preflights.push(requestTimeoutMs);
					return requestTimeoutMs;
				},
			}),
			definePlugin({
				id: "right",
				descriptors: rightDescriptors,
				help: helpOf("right"),
				registrySetting: "registries",
				plugin: Plugin.make({
					...details,
					id: "different",
					experimental: preview ? [{ id: "preview", settings: ["depth"] }] : [],
					examples: ["x"],
					settings: {
						registries,
						depth: Setting.Int,
						mirror: Setting.Array(Setting.String).pipe(Setting.withDefault([])),
						token: Setting.String.pipe(
							Setting.withDefault("hidden-value"),
							Setting.secret,
						),
					},
					rules: ({ settings }) => {
						right.flags.push({ depth: settings.depth, mirror: settings.mirror });
						return ecosystemNamed("different");
					},
					registry: ({ settings }) => backendOf(right, settings.registries),
				}),
				preflightTimeoutMs: (requestTimeoutMs) => {
					right.preflights.push(requestTimeoutMs);
					return requestTimeoutMs;
				},
			}),
		],
	} as const satisfies BundleCommandInput;

	return { input, left, right };
};

/** Runs the command `input` builds, whose plugins need nothing from the host. */
const runWith = (input: BundleCommandInput, argv: ReadonlyArray<string>): Promise<string> =>
	printedBy(makeBundleCommand<BundleCommandInput>(input), argv, Layer.empty);

/** The flag names of `help`, in the order it lists them. */
const flagOrder = (help: string): ReadonlyArray<string> =>
	[...help.matchAll(/^ {2}--([a-z:-]+)/gm)].flatMap(([, name]) => name ?? []);

describe("a command built from two plugins", () => {
	it.for([
		{ layout: "flat" },
		{ platformThreshold: 0 },
		{ allVersions: false },
		{ includePrerelease: false },
		{ integrityVerified: true },
		{ platforms: "linux" },
	])(
		"rejects invalid manifest options %j before writing any output",
		async (fields, { onTestFinished }) => {
			const cwd = await mkdtemp(join(tmpdir(), "packall-options-"));
			onTestFinished(() => rm(cwd, { recursive: true, force: true }));
			const { input } = plugins(false, () =>
				Object.assign(ecosystemNamed("left"), { manifestOptions: () => fields }),
			);
			const result = await streamsOf(
				makeBundleCommand(input),
				["x", "right:x", "--no-config", "--layout", "dir", "--out", join(cwd, "out")],
				Layer.empty,
			);
			expect(result.exits).toEqual([[1, "OutputError"]]);
			expect(await readdir(cwd)).toEqual([]);
		},
	);

	it("prints the same config schema as a host with the active registrations", async () => {
		const { input, left, right } = plugins();
		const host = Host.make({
			default: input.default,
			toolVersion: input.toolVersion,
			plugins: input.ecosystems.map(({ id, plugin }) => [id, plugin] as const),
		});
		const output = await runWith(input, ["config", "schema"]);
		expect(JSON.parse(output)).toEqual(host.configSchema());
		expect(output).not.toContain("hidden-value");
		expect([left.backends, right.backends]).toEqual([0, 0]);
	});
	const custom = (
		id: string,
		seen: unknown[],
		extra: Setting.Fields = { registry: Setting.Array(Setting.String) },
	) =>
		definePlugin({
			id,
			descriptors: {},
			help: helpOf(id),
			preflightTimeoutMs: (ms) => ms,
			plugin: Plugin.make({
				id,
				version: "1.0.0",
				description: "Exercises short and repeatable settings",
				settings: {
					ecosystem: Setting.String,
					...extra,
					e: Setting.String,
					h: Setting.String,
					v: Setting.String,
					nums: Setting.Array(Setting.Int),
					peer: Setting.Boolean,
					bools: Setting.Array(Setting.Boolean),
				},
				rules: ({ settings }) => {
					seen.push(settings);
					return ecosystemNamed(id);
				},
				registry: () => Effect.succeed(registry),
			}),
		});
	it("keeps sensitive choices out of serialized host and command schemas", async () => {
		const url = "https://example.invalid/simple/?region=local";
		const publicUrl = "https://example.invalid/simple/";
		const choice = Setting.String.pipe(Setting.withSchema(Schema.Literals([url, "other"])));
		const entry = custom("example", [], {
			index: choice.pipe(
				Setting.withDefault(url),
				Setting.withDescription("Examples: @scope=<url>"),
			),
			indexes: Setting.Array(choice).pipe(Setting.withDefault([url])),
			shared: choice,
			pattern: Setting.String.pipe(
				Setting.withSchema(Schema.String.check(Schema.isPattern(/^https:/u))),
				Setting.withDefault(url),
			),
			mirror: Setting.String.pipe(
				Setting.withSchema(Schema.Literals([publicUrl, "other"])),
				Setting.withDefault(publicUrl),
				Setting.withDescription("Policy: allow fallback?"),
			),
			note: Setting.String.pipe(Setting.withDescription(`Use ${publicUrl} for @scope`)),
			hidden: Setting.String.pipe(
				Setting.withDescription("Example: https://example.invalid/#hidden-example"),
			),
		});
		const input = {
			name: "test",
			default: entry.id,
			toolVersion: "1",
			ecosystems: [entry],
		} as const;
		const host = Host.make({
			default: entry.id,
			toolVersion: input.toolVersion,
			plugins: [[entry.id, entry.plugin]],
		});
		for (const text of [
			JSON.stringify(host.configSchema()),
			await runWith(input, ["config", "schema"]),
		]) {
			expect.soft(text).not.toContain("region=local");
			expect.soft(text).not.toContain("hidden-example");
			const fields = JSON.parse(text).properties.plugins.properties.example.properties;
			expect
				.soft(fields.index)
				.toEqual({ type: "string", description: "Examples: @scope=<url>" });
			expect.soft(fields.indexes).toEqual({ type: "array", items: { type: "string" } });
			expect.soft(fields.shared).toEqual({ type: "string" });
			expect.soft(fields.pattern).toEqual({ type: "string", pattern: "^https:" });
			expect.soft(fields.mirror).toEqual({
				type: "string",
				enum: [publicUrl, "other"],
				default: publicUrl,
				description: "Policy: allow fallback?",
			});
			expect.soft(fields.note.description).toBe(`Use ${publicUrl} for @scope`);
		}
	});
	it("resolves experimental aliases before policy, discovery and help", async () => {
		const { input, right, left } = plugins();
		const [first, second] = input.ecosystems;
		const mixed = {
			...input,
			ecosystems: [first, { ...second, aliases: ["r"] }],
			experimental: ["r"],
		} as const;
		const args = ["r:x", "--experimental-policy", "deny", "--dry-run"];
		expect.soft(await runWith(mixed, args)).toContain("--experimental right");
		expect
			.soft(JSON.parse(await runWith(mixed, ["plugin", "show", "r", "--json"])))
			.toMatchObject({ name: "right", experimental: true });
		expect
			.soft(await runWith(mixed, ["--help"]))
			.toContain("Experimental in this version: right");
		expect.soft(left.backends + right.backends).toBe(0);
		expect(await runWith(mixed, [...args, "--experimental", "right"])).toContain(
			"resolved 1 package",
		);
		expect(right.backends).toBe(1);
	});
	it("rejects unknown experimental registrations at composition", () => {
		const mixed = { ...plugins().input, experimental: ["missing"] };
		expect(() => makeBundleCommand(mixed)).toThrow(/experimental.*missing/i);
		expect(() => descriptorsFor(mixed)).toThrow(/experimental.*missing/i);
	});
	it("uses registration aliases in presentation helpers", () => {
		const { input } = plugins();
		const [first, second] = input.ecosystems;
		const mixed = { ...input, ecosystems: [first, { ...second, aliases: ["r"] }] } as const;
		expect.soft(namedEcosystem(mixed, "r:x")).toBe("right");
		expect.soft(defaultPlugin(mixed, Option.some("r")).id).toBe("right");
		expect
			.soft([...usedEcosystems(mixed, Option.some("r"), [undefined], false)])
			.toEqual(["right"]);
		expect([...usedEcosystems(mixed, Option.none(), ["r"], false)]).toEqual(["right"]);
	});
	it("keeps companion selectors qualified in fixed command replay", async () => {
		const seen: unknown[] = [];
		const left = custom("left", seen);
		const fixed = {
			name: "leftb",
			toolVersion: "1",
			ecosystems: [left],
			companion: "both",
		} as const;
		const text = await runWith(fixed, ["--left:ecosystem", "demo", "x", "--dry-run"]);
		const replay = text
			.split("\n")
			.map((line) => line.trim())
			.find((line) => line.startsWith("both "));
		expect(replay).toBe("both --ecosystem left x@latest --left:ecosystem demo");
		const { input } = plugins();
		const mixed = { ...input, ecosystems: [left, input.ecosystems[1]] } as const;
		seen.length = 0;
		expect(
			await runWith(mixed, [...(replay ?? "").split(" ").slice(1), "--dry-run"]),
		).toContain("resolved 1 package");
		expect(seen.at(-1)).toMatchObject({ ecosystem: "demo" });
	});
	const privateAndPath = {
		files: Setting.Array(Setting.String).pipe(Setting.path),
		credentials: Setting.Array(Setting.String).pipe(
			Setting.withDefault(["private-mirror"]),
			Setting.secret,
		),
	};
	it.each(["missing", "ecosystem", "peer", "nums", "bools", "files", "credentials"])(
		"rejects an incompatible registry mapping to %s at composition",
		(registrySetting) => {
			const seen: unknown[] = [];
			const left = { ...custom("left", seen, privateAndPath), registrySetting };
			const fixed = { name: "leftb", toolVersion: "1", ecosystems: [left] } as const;
			expect(() => makeBundleCommand(fixed)).toThrow(
				`left.${registrySetting} must be a non-secret string list without path resolution to serve as --registry`,
			);
			expect(seen).toEqual([]);
		},
	);
	it.each(["--registry", "--left:registry"])(
		"accepts a repeatable public string list as a custom registry mapping via %s",
		async (spelling) => {
			const seen: unknown[] = [];
			const left = { ...custom("left", seen), registrySetting: "registry" };
			const { input } = plugins();
			const mixed = { ...input, ecosystems: [left, input.ecosystems[1]] } as const;

			const argv = [
				spelling,
				"https://a.example",
				spelling,
				"https://b.example",
				"x",
				"--dry-run",
			];
			const text = await runWith(mixed, argv);
			expect(text).toContain("resolved 1 package");
			expect(seen.at(-1)).toMatchObject({
				registry: ["https://a.example", "https://b.example"],
			});
		},
	);
	it.each(["leftb", "both"])(
		"keeps a flag-shaped setting value attached in %s replay",
		async (program) => {
			const seen: unknown[] = [];
			const left = custom("left", seen, { word: Setting.String });
			const fixed = {
				name: "leftb",
				toolVersion: "1",
				ecosystems: [left],
				companion: "both",
			} as const;
			const { input } = plugins();
			const mixed = { ...input, ecosystems: [left, input.ecosystems[1]] } as const;
			const text = await runWith(fixed, ["x", "--word=--force", "--dry-run"]);
			const command = program === "leftb" ? fixed : mixed;
			const line = text
				.split("\n")
				.map((part) => part.trim())
				.find((part) => part.startsWith(program + " "));
			expect(line).toContain("word=--force");
			const args = (line ?? "").replaceAll('"', "").split(" ").slice(1);
			seen.length = 0;
			expect(await runWith(command, [...args, "--dry-run"])).toContain("resolved 1 package");
			expect(seen.at(-1)).toMatchObject({ word: "--force" });
		},
	);
	it("replays option-shaped config paths with the same file on both commands", async ({
		onTestFinished,
	}) => {
		const cwd = await mkdtemp(join(tmpdir(), "packall-option-"));
		onTestFinished(() => rm(cwd, { recursive: true, force: true }));
		await writeFile(
			join(cwd, "--team.json"),
			JSON.stringify({ plugins: { left: { alpha: false } } }),
		);
		const { input, left } = plugins();
		const fixed = makeBundleCommand({
			name: "leftb",
			toolVersion: "1",
			companion: "both",
			ecosystems: [input.ecosystems[0]],
		});
		const mixed = makeBundleCommand(input);
		const preview = await streamsOf(
			fixed,
			["x", "--config=--team.json", "--dry-run"],
			Layer.empty,
			undefined,
			{ cwd },
		);
		const checkReplay = async (name: string, command: typeof fixed) => {
			const line = preview.stderr
				.split("\n")
				.map((l) => l.trim())
				.find((l) => l.startsWith(name + " "));
			expect(line).toContain("--config=--team.json");
			left.flags.length = 0;
			const replay = await streamsOf(
				command,
				[...(line ?? "").split(" ").slice(1), "--dry-run"],
				Layer.empty,
				undefined,
				{ cwd },
			);
			expect(replay.exits).toEqual([]);
			expect(left.flags.at(-1)).toEqual({ alpha: false });
		};
		await checkReplay("leftb", fixed);
		await checkReplay("both", mixed);
	});
	it.each([
		"start\tend",
		"https://user:private@mirror.example/path",
		"https://mirror.example/?token=private",
	])("withholds both commands when a setting would change in display (%s)", async (value) => {
		const seen: unknown[] = [];
		const left = custom("left", seen, { word: Setting.String });
		const fixed = {
			name: "leftb",
			toolVersion: "1",
			ecosystems: [left],
			companion: "both",
		} as const;
		const text = await runWith(fixed, ["x", "--word", value, "--dry-run"]);
		expect(seen.at(-1)).toMatchObject({ word: value });
		expect(text).toContain("Re-run your original command");
		expect(text).not.toMatch(/startend|private|^    (?:leftb|both) /m);
	});
	it("withholds both suggestions when an active registry override would change", async () => {
		const { input, left } = plugins();
		const fixed = {
			name: "leftb",
			toolVersion: "1",
			ecosystems: [input.ecosystems[0]],
			companion: "both",
		} as const;
		const url = "https://mirror.example/?token=private";
		const text = await runWith(fixed, ["x", "--registry", url, "--dry-run"]);
		expect(left.registries).toEqual([[url]]);
		expect(text).toContain("Re-run your original command");
		expect(text).not.toMatch(/private|^    (?:leftb|both) /m);
	});
	it("round trips serialized project values and path lists without personal settings or credentials", async ({
		onTestFinished,
	}) => {
		const cwd = await mkdtemp(join(tmpdir(), "packall-save-"));
		const network = "//fileserver/engineering/work/@scope/project/.npmrc";
		onTestFinished(() => rm(cwd, { recursive: true, force: true }));
		const locations = { cwd, userConfigDir: join(cwd, "user") };
		const seen: unknown[] = [];
		const entry = custom("left", seen, {
			...privateAndPath,
			count: Setting.String.pipe(Setting.withSchema(Schema.NumberFromString)),
			url: Setting.String,
		});
		const command = makeBundleCommand({
			name: "both",
			toolVersion: "1",
			default: "left",
			ecosystems: [entry],
			schemaUri: "./schema.json",
		});
		const invoke = (...args: string[]) =>
			streamsOf(command, args, Layer.empty, undefined, locations);
		await mkdir(join(locations.userConfigDir, "packall"), { recursive: true });
		await writeFile(
			join(locations.userConfigDir, "packall", "packall.config.json"),
			JSON.stringify({
				$schema: "personal.json",
				prod: true,
				retries: 7,
				experimental: ["*"],
				plugins: { left: { peer: true, nums: [1] } },
			}),
		);
		await writeFile(
			join(cwd, "packall.config.json"),
			JSON.stringify({
				retries: 0,
				plugins: {
					left: {
						count: "003",
						nums: [],
						files: ["@scope/a", "sub/b", network],
						credentials: ["private-file"],
						url: "https://a:private-query@example.org/",
					},
				},
			}),
		);
		const files = await invoke("config", "print");
		expect(files.stdout).not.toMatch(/private|credentials/);
		expect.soft(JSON.parse(files.stdout).plugins.left.files).toContain(resolve(network));
		expect(JSON.parse(files.stdout)).toMatchObject({
			harness: { prod: true, retries: 0 },
			plugins: { left: { peer: true, count: "003", nums: [], url: "<redacted>" } },
			sources: { harness: { prod: { kind: "user" }, retries: { kind: "project" } } },
		});
		const target = join(cwd, "sub", "saved.json");
		const flags = ["--credentials", "private-cli", "--no-prod", "--save-config", target];
		const inspect = await invoke("--print-config", ...flags);
		expect(inspect.stdout).not.toMatch(/private|credentials/);
		expect(JSON.parse(inspect.stdout).harness.prod).toBe(false);
		const saved = await invoke("x", ...flags, "--out", join(cwd, "out"), "--no-verify");
		expect(saved.exits).toEqual([]);
		expect(seen.at(-1)).toMatchObject({
			count: 3,
			peer: true,
			credentials: ["private-cli"],
			files: [join(cwd, "@scope", "a"), join(cwd, "sub", "b"), resolve(network)],
		});
		expect(JSON.parse(await readFile(target, "utf8"))).toEqual({
			$schema: "./schema.json",
			prod: false,
			retries: 0,
			plugins: {
				left: { count: "003", nums: [], files: ["../@scope/a", "b", expect.any(String)] },
			},
		});
		const reloaded = await invoke("--config", target, "x", "--dry-run");
		expect(reloaded.exits).toEqual([]);
		expect(seen.at(-1)).toMatchObject({
			count: 3,
			files: [join(cwd, "@scope", "a"), join(cwd, "sub", "b"), resolve(network)],
		});
		expect(seen.at(-1)).not.toHaveProperty("peer", true);
	});
	it.for(["right", "deny", "unrelated"])(
		"never restores a personal wildcard on reload when a secret is %s",
		async (token, { onTestFinished }) => {
			const cwd = await mkdtemp(join(tmpdir(), "packall-approvals-"));
			onTestFinished(() => rm(cwd, { recursive: true, force: true }));
			const userConfigDir = join(cwd, "user");
			const sub = join(cwd, "sub");
			const target = join(sub, "packall.config.json");
			await mkdir(join(userConfigDir, "packall"), { recursive: true });
			await mkdir(join(cwd, ".git"));
			await mkdir(sub);
			await writeFile(
				join(userConfigDir, "packall", "packall.config.json"),
				JSON.stringify({
					experimental: ["*"],
					plugins: { right: { token } },
				}),
			);
			const project = { experimental: ["right"], experimentalPolicy: "deny" };
			await writeFile(join(cwd, "packall.config.json"), JSON.stringify(project));
			const { input, left, right } = plugins(true);
			const command = makeBundleCommand({ ...input, experimental: ["right"] });
			const result = await streamsOf(
				command,
				["x", "--save-config", target, "--out", join(cwd, "out")],
				Layer.empty,
				undefined,
				{ cwd, userConfigDir },
			);
			const blocked = token !== "unrelated";
			expect(result.exits).toEqual(blocked ? [[2, "InputError"]] : []);
			expect(result.stderr.includes("--save-config")).toBe(blocked);
			expect(result.stderr).not.toContain(token);
			expect(left.backends).toBe(blocked ? 0 : 1);
			expect(await readdir(sub)).toEqual(blocked ? [] : ["packall.config.json"]);
			const active = blocked ? join(cwd, "packall.config.json") : target;
			expect(JSON.parse(await readFile(active, "utf8"))).toEqual(project);
			const fresh = await streamsOf(
				command,
				["right:x", "--right:depth", "1", "--dry-run"],
				Layer.empty,
				undefined,
				{ cwd: sub, userConfigDir },
			);
			expect(fresh.exits).toEqual([[2, "ExperimentalNotEnabledError"]]);
			expect(right.backends).toBe(0);
		},
	);
	it.for(["created", "edited"])(
		"protects a config %s during a bundle",
		async (action, { onTestFinished }) => {
			const cwd = await mkdtemp(join(tmpdir(), "packall-race-"));
			onTestFinished(() => rm(cwd, { recursive: true, force: true }));
			const target = join(cwd, "team.json");
			if (action === "edited") await writeFile(target, "{}");
			const { input } = plugins();
			const [left] = input.ecosystems;
			const command = makeBundleCommand({
				...input,
				ecosystems: [
					{
						...left,
						prepare: (request) =>
							left
								.prepare(request)
								.pipe(
									Effect.tap(() =>
										Effect.promise(() => writeFile(target, "another writer")),
									),
								),
					},
				],
			});
			const result = await streamsOf(
				command,
				["x", "--no-config", "--save-config", target, "--out", join(cwd, "out")],
				Layer.empty,
				[key("down"), key("enter")],
				{ cwd },
			);
			expect(result.exits).toHaveLength(1);
			expect(await readFile(target, "utf8")).toBe("another writer");
			expect((await readdir(cwd)).toSorted()).toEqual(["out", "team.json"]);
		},
	);
	it("leaves custom starters unpinned unless given a schema URI", async ({ onTestFinished }) => {
		const cwd = await mkdtemp(join(tmpdir(), "packall-init-"));
		onTestFinished(() => rm(cwd, { recursive: true, force: true }));
		const { input } = plugins();
		const command = makeBundleCommand(input);
		await streamsOf(command, ["config", "init"], Layer.empty, undefined, { cwd });
		expect(JSON.parse(await readFile(join(cwd, "packall.config.json"), "utf8"))).toEqual({});
		await streamsOf(
			command,
			["config", "init", "team.json", "--schema", "./offline.json"],
			Layer.empty,
			undefined,
			{ cwd },
		);
		expect(JSON.parse(await readFile(join(cwd, "team.json"), "utf8"))).toEqual({
			$schema: "./offline.json",
		});
	});
	it("qualifies a fixed switch when its companion needs a value for the same name", async () => {
		const seen: unknown[] = [];
		const left = custom("left", seen, { depth: Setting.Boolean });
		const fixed = {
			name: "leftb",
			toolVersion: "1",
			ecosystems: [left],
			companion: "both",
		} as const;
		const text = await runWith(fixed, ["--no-depth", "x", "--dry-run"]);
		expect(text).toContain("leftb x@latest --no-depth");
		const replay = text
			.split("\n")
			.map((line) => line.trim())
			.find((line) => line.startsWith("both "));
		expect(replay).toBe("both --ecosystem left x@latest --no-left:depth");
		const { input } = plugins();
		const mixed = { ...input, ecosystems: [left, input.ecosystems[1]] } as const;
		seen.length = 0;
		expect(
			await runWith(mixed, [...(replay ?? "").split(" ").slice(1), "--dry-run"]),
		).toContain("resolved 1 package");
		expect(seen.at(-1)).toMatchObject({ depth: false });
	});
	it("keeps a secret registry list out of command output and composition diagnostics", async () => {
		const seen: unknown[] = [];
		const left = { ...custom("left", seen, privateAndPath), registrySetting: "credentials" };
		const fixed = { name: "leftb", toolVersion: "1", ecosystems: [left] } as const;
		const attempt = async () =>
			runWith(fixed, ["--registry", "private-override", "x", "--dry-run"]);
		const output = await attempt().catch((error: unknown) => String(error));
		expect.soft(output).not.toMatch(/private-mirror|private-override/);
		expect(output).toMatch(/TypeError: left.credentials must be a non-secret string list/);
		expect(seen).toEqual([]);
	});
	describe.each(["text", "json"])("parser diagnostics in %s", (format) => {
		const flags = format === "json" ? ["--json"] : [];
		const fixture = () => {
			const seen: unknown[] = [];
			const left = custom("left", seen, {
				pin: Setting.Int.pipe(Setting.secret),
				key: Setting.String.pipe(Setting.path, Setting.secret),
				count: Setting.Int,
			});
			const { input } = plugins();
			const mixed = { ...input, ecosystems: [left, input.ecosystems[1]] } as const;
			return { seen, mixed };
		};
		it.each(["pin", "left:pin", "key", "left:key"])(
			"conceals the rejected --%s value and expectation",
			async (name) => {
				const { seen, mixed } = fixture();
				const args = ["x", "--" + name, "private-marker.invalid", ...flags];
				const shorthand = await runWith(mixed, args);
				const pack = await runWith(mixed, ["pack", ...args]);
				for (const text of [shorthand, pack]) {
					expect(text).not.toContain("private-marker");
					expect(text).toContain("<redacted>");
					const message = format === "json" ? JSON.parse(text).error.message : text;
					expect(message).toContain("--" + name);
					expect(message).toContain("a valid value for this setting");
				}
				expect(seen).toEqual([]);
			},
		);
		it("keeps the rejected value for a public flag", async () => {
			const { mixed } = fixture();
			const text = await runWith(mixed, ["x", "--count", "public-marker", ...flags]);
			expect(text).toContain("public-marker");
		});
	});
	it("lists setting features without gating their whole registration", async () => {
		const { input, right } = plugins(true);
		const text = await runWith(input, [
			"right:x",
			"--right:depth",
			"1",
			"--experimental",
			"none",
			"--dry-run",
		]);
		expect.soft(text).toContain("Experimental in this version: right:preview.");
		expect.soft(text).toContain("right:preview support is experimental");
		const help = await runWith(input, ["--help"]);
		expect.soft(help).toContain("Experimental in this version: right:preview");
		expect.soft(help).toContain('"right:*"');
		expect.soft(help).not.toContain("pypi:*");
		expect(
			JSON.parse(await runWith(input, ["plugin", "show", "right", "--json"])),
		).toMatchObject({ experimental: false, features: [{ id: "right:preview" }] });
		expect(right.backends).toBe(1);
	});
	it("recommends a complete CLI replacement for partially approved features", async ({
		onTestFinished,
	}) => {
		const { input, right } = plugins(true);
		const mixed = { ...input, experimental: ["right"] } as const;
		const directory = await mkdtemp(join(tmpdir(), "packall-gates-"));
		onTestFinished(() => rm(directory, { recursive: true, force: true }));
		const path = join(directory, "team.json");
		await writeFile(
			path,
			JSON.stringify({ experimentalPolicy: "deny", experimental: ["right"] }),
		);
		const args = ["right:x", "--right:depth", "1", "--config", path, "--dry-run"];
		const denied = await runWith(mixed, args);
		expect(right.backends).toBe(0);
		const suggestion = denied.match(/Pass (.+) to bundle/)?.[1];
		expect(suggestion).toBe("--experimental right --experimental right:preview");
		expect(await runWith(mixed, [...args, ...(suggestion ?? "").split(" ")])).toContain(
			"resolved 1 package",
		);
		expect(right.backends).toBe(1);
	});
	it("uses the retained config for fixed command feature approvals", async ({
		onTestFinished,
	}) => {
		const { input } = plugins(true);
		const fixed = {
			name: "rightb",
			toolVersion: "1",
			ecosystems: [input.ecosystems[1]],
		} as const;
		const directory = await mkdtemp(join(tmpdir(), "packall-fixed-"));
		onTestFinished(() => rm(directory, { recursive: true, force: true }));
		const path = join(directory, "team.json").replaceAll("\\", "/");
		await writeFile(path, JSON.stringify({ experimentalPolicy: "deny" }));
		const denied = await runWith(fixed, ["--config", path, "--depth", "1", "x", "--dry-run"]);
		expect.soft(denied).toContain('Add "right:preview" to the experimental array');
		expect.soft(denied).not.toContain("--experimental");
		await writeFile(
			path,
			JSON.stringify({ experimental: ["right:preview"], experimentalPolicy: "deny" }),
		);
		const preview = await runWith(fixed, ["--config", path, "--depth", "1", "x", "--dry-run"]);
		expect(preview).toContain("resolved 1 package");
		const line = preview
			.split("\n")
			.map((l) => l.trim())
			.find((l) => l.startsWith("rightb "));
		expect(line).toContain("--config");
		expect(line).not.toContain("--experimental");
	});
	it("keeps ordinary registry settings qualified in discovery and replay", async () => {
		const seen: unknown[] = [];
		const left = custom("left", seen);
		const { input } = plugins();
		const mixed = { ...input, ecosystems: [left, input.ecosystems[1]] } as const;
		const show = JSON.parse(await runWith(mixed, ["plugin", "show", "left", "--json"]));
		expect
			.soft(show.options)
			.not.toContainEqual(expect.objectContaining({ alias: "--registry" }));
		const text = await runWith(mixed, ["--left:registry", "abc", "x", "--dry-run"]);
		expect(seen.at(-1)).toMatchObject({ registry: ["abc"] });
		expect(text).toContain("both x@latest --left:registry abc");
		expect(text).not.toContain("--registry ");
	});
	it("passes URL-shaped specs intact to the default parser directly and in lists", async ({
		onTestFinished,
	}) => {
		const { input, left, right } = plugins();
		const [first, second] = input.ecosystems;
		const mixed = { ...input, ecosystems: [first, { ...second, aliases: ["https"] }] } as const;
		const directory = await mkdtemp(join(tmpdir(), "packall-scheme-"));
		onTestFinished(() => rm(directory, { recursive: true, force: true }));
		const path = join(directory, "list");
		const url = "https://host/path";
		await writeFile(path, url);
		const parser = vi.spyOn(NpmEcosystem.prototype, "parseSpec");
		onTestFinished(() => parser.mockRestore());
		await runWith(mixed, [url, "--dry-run"]);
		await runWith(mixed, ["--spec-file", path, "--dry-run"]);
		expect(parser.mock.calls).toEqual([[url], [url]]);
		expect(parser.mock.contexts).toMatchObject([{ id: "left" }, { id: "left" }]);
		expect(left.backends + right.backends).toBe(0);
	});
	it("keeps short ecosystem, help and version aliases available beside one-letter settings", async () => {
		const seen: unknown[] = [];
		const { input, right } = plugins();
		const mixed = {
			...input,
			ecosystems: [custom("left", seen), input.ecosystems[1]],
		} as const;
		expect(await runWith(mixed, ["x", "--dry-run"])).toContain("resolved 1 package");
		expect(await runWith(mixed, ["-h", "x"])).toContain("--left:h");
		expect(await runWith(mixed, ["-v", "x"])).toContain("both vtest");
		await runWith(mixed, ["-e", "right", "x", "--dry-run"]);
		expect(right.backends).toBe(1);
		await runWith(mixed, [
			"--left:e",
			"aa",
			"--left:h",
			"bb",
			"--left:v",
			"cc",
			"x",
			"--dry-run",
		]);
		expect(seen.at(-1)).toMatchObject({ e: "aa", h: "bb", v: "cc" });
	});
	it("keeps repeatable item types and the next spec when reconstructing flags", async () => {
		const seen: unknown[] = [];
		const input = {
			name: "leftb",
			toolVersion: "1.0.0",
			ecosystems: [custom("left", seen)],
		} as const;
		const args = ["--left:nums", "2", "--left:nums", "3", "--left:bools", "x"];
		const output = await runWith(input, [...args, "--dry-run"]);
		expect(seen.at(-1)).toMatchObject({ nums: [2, 3], bools: [true] });
		expect(output).toContain("--bools");
		expect.soft(output).not.toContain("--bools true");
		const flags = flagsOf(makeBundleCommand(input));
		const find = (name: string) => {
			const descriptor = flags.find((flag) => flag.name === name);
			if (!descriptor) throw new Error("Missing --" + name);
			return flagFor(descriptor);
		};
		let observed: unknown;
		const rebuilt = Command.make(
			"rebuilt",
			{ nums: find("left:nums"), bools: find("left:bools"), spec: Argument.String("spec") },
			(result) =>
				Effect.sync(() => {
					observed = result;
				}),
		);
		await Command.runWith(rebuilt, { version: "test" })(args).pipe(
			Effect.provide(NodeServices.layer),
			Effect.runPromise,
		);
		expect(observed).toEqual({ nums: [2, 3], bools: [true], spec: "x" });
	});
	it.each([false, true])(
		"rejects a registration that shadows a qualified negative (reverse %s)",
		(reverse) => {
			const left = custom("left", []);
			const other = custom("no-left", []);
			const input: BundleCommandInput = {
				name: "both",
				toolVersion: "1.0.0",
				default: "left",
				ecosystems: reverse ? [other, left] : [left, other],
			};
			expect(() => makeBundleCommand(input)).toThrow("--no-left:peer");
		},
	);
	it("routes spec-file aliases through canonical registration, policy and deduplication", async ({
		onTestFinished,
	}) => {
		const { input, right, left } = plugins();
		const [first, second] = input.ecosystems;
		const mixed = {
			...input,
			ecosystems: [first, { ...second, aliases: ["r"] }],
			experimental: ["right"],
		} as const;
		const directory = await mkdtemp(join(tmpdir(), "packall-route-"));
		onTestFinished(() => rm(directory, { recursive: true, force: true }));
		const path = join(directory, "list");
		await writeFile(path, "# comment\nr:x // comment\n");
		const args = ["--spec-file", path, "--dry-run", "--experimental-policy", "deny"];
		expect(await runWith(mixed, args)).toContain("--experimental right");
		expect(left.backends + right.backends).toBe(0);
		const output = await runWith(mixed, [...args, "--experimental", "right", "right:x"]);
		expect(output).toContain("right:x");
		expect(output).toContain("resolved 1 package");
		expect(right.backends).toBe(1);
		expect(left.backends).toBe(0);
	});
	it("skips an unrelated engine for a positional request", async () => {
		const { input, left } = plugins();
		const [first, second] = input.ecosystems;
		const unused = { ...second, prepare: () => Effect.die("unused engine prepared") };
		const text = await runWith({ ...input, ecosystems: [first, unused] }, ["x", "--dry-run"]);
		expect(text).toContain("resolved 1 package");
		expect(left.backends).toBe(1);
	});
	it.each([false, true])(
		"uses the selected alias parser in either registration order (reverse %s)",
		async (reverse) => {
			const { input, right } = plugins();
			const [, second] = input.ecosystems;
			const seen: unknown[] = [];
			const first = definePlugin({
				id: "left",
				descriptors: {},
				help: helpOf("left"),
				preflightTimeoutMs: (ms) => ms,
				plugin: Plugin.make({
					id: "left",
					version: "1.0.0",
					description: "A single mirror",
					settings: {
						mirror: Setting.String,
						depth: Setting.Boolean,
						token: Setting.Int,
					},
					rules: ({ settings }) => {
						seen.push(settings);
						return ecosystemNamed("left");
					},
					registry: () => Effect.succeed(registry),
				}),
			});
			const mixed: BundleCommandInput = {
				...input,
				ecosystems: reverse ? [second, first] : [first, second],
			};
			await runWith(mixed, [
				"-e",
				"right",
				"--mirror",
				"a",
				"--mirror",
				"b",
				"x",
				"--dry-run",
			]);
			expect(right.flags.at(-1)).toMatchObject({ mirror: ["a", "b"] });
			await runWith(mixed, [
				"--mirror",
				"c",
				"--mirror",
				"d",
				"-e",
				"right",
				"x",
				"--dry-run",
			]);
			expect(right.flags.at(-1)).toMatchObject({ mirror: ["c", "d"] });
			await runWith(mixed, ["--mirror", "only", "x", "--dry-run"]);
			expect(seen.at(-1)).toMatchObject({ mirror: "only" });
			const invalid = await runWith(mixed, [
				"--token",
				"invalid",
				"-e",
				"left",
				"x",
				"--dry-run",
			]);
			expect(invalid).toContain("Invalid --token for left");
			const valid = await runWith(mixed, [
				"--token",
				"valid",
				"-e",
				"right",
				"x",
				"--dry-run",
			]);
			expect(valid).toContain("resolved 1 package");
			expect(valid).not.toContain("--token");
			const conflict = await runWith(mixed, ["--depth", "x", "--dry-run"]);
			expect(conflict).toContain("--left:depth");
			expect(conflict).toContain("--right:depth");
			await runWith(mixed, ["--right:depth", "2", "right:x", "--dry-run"]);
			expect(right.flags.at(-1)).toMatchObject({ depth: 2 });
			await runWith({ name: "leftb", toolVersion: "1.0.0", ecosystems: [first] }, [
				"--depth",
				"--mirror",
				"only",
				"x",
				"--dry-run",
			]);
			expect(seen.at(-1)).toMatchObject({ depth: true, mirror: "only" });
		},
	);
	it("offers both ids under --ecosystem, and marks the default", async () => {
		const help = await runWith(plugins().input, ["--help"]);

		expect.soft(help).toContain("left (default), right");
		expect.soft(help).toContain("(choices: left, right)");
	});

	it("shows qualified settings and explains the flat aliases", async () => {
		const help = await runWith(plugins().input, ["--help"]);
		expect(help).toContain("--left:alpha");
		expect(help).toContain("--right:depth");
		expect(help).toContain("--right:mirror");
		expect(help).not.toContain("--alpha");
		expect(help).toContain("Flat plugin options");
	});
	it("discovers the registered namespace without preparing rules, reading defaults from disk or opening registries", async () => {
		const { input, left, right } = plugins();
		const show = await runWith(input, ["plugin", "show", "right", "--json"]);
		expect(JSON.parse(show)).toMatchObject({
			name: "right",
			implementation: "different",
			version: "1.0.0",
			examples: ["right:x"],
			options: expect.arrayContaining([
				expect.objectContaining({ flag: "--right:mirror", default: [] }),
			]),
		});
		expect(show).not.toContain("hidden-value");
		expect(JSON.parse(await runWith(input, ["plugin", "list", "--json"]))).toHaveLength(2);
		expect(left.flags).toEqual([]);
		expect(right.flags).toEqual([]);
		expect(left.backends + right.backends).toBe(0);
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
		await runWith(input, [
			"x",
			"right:x",
			"--dry-run",
			"--no-alpha",
			"--right:depth",
			"3",
			"--right:mirror",
			"https://a.example",
		]);

		expect.soft(left.flags.at(0)).toEqual({ alpha: false });
		expect.soft(right.flags.at(0)).toEqual({ depth: 3, mirror: ["https://a.example"] });
	});

	it("escapes a subcommand in the empty-input package suggestion", async () => {
		const { input, right } = plugins();
		const [first, second] = input.ecosystems;
		const mixed = {
			...input,
			ecosystems: [first, { ...second, help: { ...second.help, package: "config" } }],
		} as const;
		const flags = ["--ecosystem", "right"];
		const example = "both --ecosystem right --spec=config";
		expect(await runWith(mixed, flags)).toContain(example);
		expect(await runWith(input, flags)).toContain("both --ecosystem right right-core");
		const before = right.backends;
		await runWith(mixed, [...example.split(" ").slice(1), "--dry-run"]);
		expect(right.backends).toBe(before + 1);
	});

	it("leaves a flag nobody typed at its descriptor's default", async () => {
		const { input, left, right } = plugins();
		await runWith(input, ["x", "right:x", "--dry-run"]);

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
		return {
			input: { name: "rightb", toolVersion: "1.0.0", ecosystems: [plugin] } as const,
			right,
		};
	};

	it("has that plugin's flags and no --ecosystem", async () => {
		const order = flagOrder(await runWith(fixed().input, ["--help"]));

		expect.soft(order).not.toContain("ecosystem");
		expect.soft(order).not.toContain("alpha");
		expect.soft(order).toContain("right:depth");
	});

	it("suggests its own package and manifest", async () => {
		const printed = await runWith(fixed().input, []);
		expect(printed).toContain("rightb right-core");
		expect(printed).toContain("rightb --file right.toml");
	});

	it("keeps local prod and platform independent from the shared harness", async ({
		onTestFinished,
	}) => {
		const seen: unknown[] = [];
		const local = definePlugin({
			id: "left",
			descriptors: {},
			help: helpOf("left"),
			preflightTimeoutMs: (ms) => ms,
			plugin: Plugin.make({
				id: "left",
				version: "1.0.0",
				description: "Records shared and local choices",
				settings: {
					prod: Setting.Boolean,
					noProd: Setting.Boolean,
					platform: Setting.String,
				},
				rules: ({ settings, harness }) => {
					seen.push({ settings, harness });
					return ecosystemNamed("left");
				},
				registry: () => Effect.succeed(registry),
			}),
		});
		await runWith({ name: "leftb", toolVersion: "1.0.0", ecosystems: [local] }, [
			"x",
			"--dry-run",
			"--prod",
			"--no-left:prod",
			"--platform",
			"linux",
			"--left:platform",
			"windows",
		]);
		expect(seen.at(-1)).toMatchObject({
			settings: { prod: false, platform: "windows" },
			harness: { prod: true, platforms: { targets: [{ os: "linux" }] } },
		});
		const directory = await mkdtemp(join(tmpdir(), "packall-alias-"));
		onTestFinished(() => rm(directory, { force: true, recursive: true }));
		const config = join(directory, "config.json");
		await writeFile(config, JSON.stringify({ prod: true }));
		await runWith({ name: "leftb", toolVersion: "1.0.0", ecosystems: [local] }, [
			"x",
			"--config",
			config,
			"--dry-run",
			"--no-prod",
			"--left:no-prod",
		]);
		expect(seen.at(-1)).toMatchObject({ settings: { noProd: true }, harness: { prod: false } });
	});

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
			preflightTimeoutMs: (requestTimeoutMs) => requestTimeoutMs,
			plugin: Plugin.make({
				id,
				version: "1.0.0",
				description: "Host services",
				rules: () => ecosystemNamed(id),
				registry: () =>
					Effect.gen(function* () {
						seen.push((yield* host).registry);
						return registry;
					}),
			}),
		});

	it("requires every one of them, and reaches the one its run needs", async () => {
		const seen: Array<string> = [];
		const command = makeBundleCommand({
			name: "both",
			toolVersion: "1.0.0",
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
	it("exposes configuration on every command and policy only on mixed commands", () => {
		const { input } = plugins();
		const mixed = descriptorsFor(input);
		const fixed = descriptorsFor({
			name: "one",
			toolVersion: "1.0.0",
			ecosystems: [input.ecosystems[0]],
		});
		for (const controls of [fixed, mixed]) {
			expect(controls.config.name).toBe("config");
			expect(controls.noConfig.name).toBe("no-config");
			expect(controls.printConfig.name).toBe("print-config");
			expect(controls.saveConfig.name).toBe("save-config");
		}
		expect(mixed.experimentalPolicy.name).toBe("experimental-policy");
		expect(fixed).not.toHaveProperty("experimentalPolicy");
	});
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
			descriptorsFor({
				name: "one",
				toolVersion: "1.0.0",
				ecosystems: [{ ...left, descriptors }],
			}),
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
			descriptorsFor({
				name: "one",
				toolVersion: "1.0.0",
				ecosystems: [{ ...right, descriptors }],
			}),
		).toThrow("for itself");
	});

	it("lists a plugin's flag after the last of its group when the group has no anchor", () => {
		const { input } = plugins();
		const [left] = input.ecosystems;
		const descriptors = { verbose: { ...leftDescriptors.alpha, group: Setting.Group.Other } };
		const keys = Object.keys(
			descriptorsFor({
				name: "one",
				toolVersion: "1.0.0",
				ecosystems: [{ ...left, descriptors }],
			}),
		);

		expect(keys.slice(-2)).toEqual(["yes", "verbose"]);
	});

	it("lists a plugin's own group after every other flag, its flags in declaration order", () => {
		const { input } = plugins();
		const [left] = input.ecosystems;
		const descriptors = {
			vendored: { ...leftDescriptors.alpha, name: "vendored", group: "Vendoring" },
			alpha: leftDescriptors.alpha,
			vendorDir: { ...leftDescriptors.alpha, name: "vendor-dir", group: "Vendoring" },
		} as const;
		const keys = Object.keys(
			descriptorsFor({
				name: "one",
				toolVersion: "1.0.0",
				ecosystems: [{ ...left, descriptors }],
			}),
		);

		expect.soft(keys.slice(-3)).toEqual(["yes", "vendored", "vendorDir"]);
		expect.soft(keys.indexOf("alpha")).toBe(keys.indexOf("platform") - 1);
	});

	const groupedPlugin = <const D extends FlagDescriptors>(descriptors: D) =>
		definePlugin({
			id: "grouped",
			descriptors,
			help: helpOf("grouped"),
			plugin: Plugin.make({
				id: "grouped",
				version: "1.0.0",
				description: "Groups its settings",
				settings: {
					alpha: Setting.Boolean.pipe(Setting.withGroup("Ignored")),
					vendored: Setting.Boolean.pipe(Setting.withGroup("Vendoring")),
				},
				rules: () => ecosystemNamed("grouped"),
				registry: () => Effect.succeed(registry),
			}),
			preflightTimeoutMs: (requestTimeoutMs) => requestTimeoutMs,
		});

	it("groups a qualified flag by its descriptor, then its setting, then Registry or Other", () => {
		const { input } = plugins();
		const groupOf = (name: string) =>
			flagsOf(makeBundleCommand(input)).find((flag) => flag.name === name)?.group;

		expect.soft(groupOf("right:depth")).toBe(Setting.Group.Selection);
		expect.soft(groupOf("right:mirror")).toBe(Setting.Group.Registry);
		expect.soft(groupOf("right:registry")).toBe(Setting.Group.Registry);
		expect.soft(groupOf("right:token")).toBe(Setting.Group.Other);

		const grouped = groupedPlugin({
			alpha: { ...leftDescriptors.alpha, ecosystem: "grouped", group: "Walk" },
		});
		const flags = flagsOf(
			makeBundleCommand({ name: "groupedb", toolVersion: "1.0.0", ecosystems: [grouped] }),
		);
		const groupedOf = (name: string) => flags.find((flag) => flag.name === name)?.group;

		expect.soft(groupedOf("grouped:alpha")).toBe("Walk");
		expect.soft(groupedOf("grouped:vendored")).toBe("Vendoring");
	});

	it("refuses a plugin whose flag writes a core group in another case", () => {
		expect(() =>
			groupedPlugin({ alpha: { ...leftDescriptors.alpha, group: "Selection" } }),
		).toThrow('as "selection"');
	});

	it("refuses a flag two plugins both declare", () => {
		const { input } = plugins();
		const [left, right] = input.ecosystems;
		const clashing = { ...right, descriptors: { alpha: rightDescriptors.depth } };

		expect(() =>
			descriptorsFor({
				name: "both",
				toolVersion: "1.0.0",
				default: "left",
				ecosystems: [left, clashing],
			}),
		).toThrow("two flags");
	});
});

describe("usedEcosystems", () => {
	const { input } = plugins();
	const [left] = input.ecosystems;
	const fixed = {
		name: "one",
		toolVersion: "1.0.0",
		ecosystems: [left],
	} as const satisfies BundleCommandInput;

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

	it("attaches option-like text in scalar and repeated flags", () => {
		const word = {
			...rightDescriptors.mirror,
			name: "right:word",
			type: { _tag: "Text", default: undefined },
		} as const;
		expect(
			flagArguments(
				{ word, mirror: rightDescriptors.mirror },
				{ word: "--force", mirror: ["-v", "plain", "--"] },
			),
		).toEqual(["--right:word=--force", "--mirror=-v", "--mirror", "plain", "--mirror=--"]);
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
