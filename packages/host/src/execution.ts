import * as Cause from "effect/Cause";
import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import type {
	Archiver,
	Ecosystem,
	LockedTree,
	PackageSpec,
	PlatformFilter,
	Registry,
} from "@packall/core";
import {
	allPlatforms,
	DEFAULT_PREFLIGHT_TIMEOUT,
	defaultBundleOptions,
	Layout,
	Layouts,
	layerCallbackProgress,
	plan,
	planLocked,
	prepareFileBundle,
	prepareResolved,
	Progress,
	Registries,
} from "@packall/core";
import type { HarnessOptions, Plugin, RunInputs, Setting } from "@packall/plugin";
import { BundleError, reporter } from "./events.js";
import type { BundleEvent, BundleReport } from "./events.js";
import type { inspection } from "./inspection.js";
import { checkedSelection, isLockedTree } from "./lockfile.js";
import { prepareManager } from "./manager.js";
import type { InspectionRequest, Registration, Route } from "./routing.js";
import { projectRunInputs } from "./run-inputs.js";

type Tool = { readonly toolName: string; readonly toolVersion: string };
type Storage = FileSystem.FileSystem | Path.Path | Digest.Digest | Archiver;
type Evaluate = ReturnType<typeof inspection>;
type Reporter = ReturnType<typeof reporter>;

/**
 * Supply an already parsed lockfile for the selected default engine. A dry run
 * requires no storage. The default report is manifest v2. Select files for
 * managers, whose inventories lack engine resolution and registry defaults.
 * Return a platform filter from replan to resolve again once with the same
 * registry caches. Each selected manager must support planning for that preview.
 * @since next
 */
export type BundleRequest = Omit<InspectionRequest, "inputs" | "dryRun"> & {
	readonly lockfile?: LockedTree;
	readonly layout?: Layout;
	readonly archiveName?: string;
	readonly report?: "v2" | "files";
	readonly overwrite?: "fail" | "replace";
	readonly replan?: (preview: BundleReport) => PlatformFilter | undefined;
	readonly onEvent?: (event: BundleEvent) => void;
} & (
		| { readonly dryRun: true; readonly outDir?: string }
		| { readonly dryRun?: false; readonly outDir: string }
	);

type Inputs = RunInputs<Setting.Fields>;
type Engine<R> = Plugin.Engine<Inputs, R>;
type Manager<R> = Plugin.Manager<Plugin.BundleInputs<Setting.Fields>, R>;
type Entry<R> = Registration & { readonly plugin: Engine<R> | Manager<R> };

const callback = Schema.declare(
	(value): value is (...args: never[]) => unknown => typeof value === "function",
);
const isOutput = Schema.is(
	Schema.Struct({
		dryRun: Schema.optional(Schema.Boolean),
		outDir: Schema.optional(Schema.String),
		layout: Schema.optional(Schema.Literals(Layouts)),
		archiveName: Schema.optional(Schema.String),
		overwrite: Schema.optional(Schema.Literals(["fail", "replace"])),
		report: Schema.optional(Schema.Literals(["v2", "files"])),
		onEvent: Schema.optional(callback),
		replan: Schema.optional(callback),
	}),
);

function checked(request: BundleRequest) {
	if (
		!isOutput(request) ||
		(!request.dryRun && !request.outDir?.trim()) ||
		"inputs" in request ||
		(request.lockfile !== undefined && !isLockedTree(request.lockfile))
	)
		throw new TypeError("Invalid output options");
	return {
		layout: request.layout ?? Layout.Single,
		outDir: request.outDir ?? "",
		force: request.overwrite === "replace",
		archiveName: request.archiveName,
	};
}

function harnessOptions(harness: Partial<HarnessOptions> = {}): HarnessOptions {
	return {
		prod: harness.prod ?? false,
		platforms: harness.platforms ?? allPlatforms,
		requestTimeoutMs: harness.requestTimeoutMs ?? DEFAULT_PREFLIGHT_TIMEOUT,
		retries: harness.retries ?? 3,
		registryFallback: harness.registryFallback ?? false,
	};
}

function registeredRules(name: string, rules: Ecosystem): Ecosystem {
	if (rules.id === name) return rules;
	// Registration names can differ from a frozen plugin's id. Its methods and
	// accessors still need the original receiver to read private fields.
	const target: Ecosystem = Object.create(rules);
	return new Proxy(target, {
		get(_, key) {
			if (key === "id") return name;
			const value: unknown = Reflect.get(rules, key);
			return typeof value === "function" ? value.bind(rules) : value;
		},
	});
}

function parse(
	route: Route,
	rules: Ecosystem,
	fallback: string | undefined,
): PackageSpec | undefined {
	const parsed = rules.parseSpec(route.spec);
	if (parsed._tag !== "Parsed") throw new TypeError("Invalid spec");
	const { condition } = parsed.spec;
	if (
		condition !== undefined &&
		!rules.environments().some((env) => rules.conditionHolds(condition, env))
	)
		return;
	return {
		...parsed.spec,
		raw: route.raw,
		ecosystem: route.registration === fallback ? undefined : route.registration,
	};
}

export const prepareEngine = <R, S extends Setting.Fields = Setting.Fields>(
	name: string,
	plugin: Plugin.Engine<RunInputs<S>, R>,
	inputs: RunInputs<S>,
	lockfile: LockedTree | undefined,
	fileSettings?: readonly unknown[],
) =>
	Effect.try({
		try: () => {
			const rules = plugin.rules(
				lockfile || fileSettings
					? Object.freeze({
							...inputs,
							...(lockfile ? { lockfile } : {}),
							...(fileSettings ? { fileSettings } : {}),
						})
					: inputs,
			);
			const selected = lockfile ? rules.lockSelection : undefined;
			const selection = selected === undefined ? undefined : checkedSelection(selected);
			return {
				rules: registeredRules(name, rules),
				lockfile: selection ? selection.tree : lockfile,
				warnings: selection?.warnings ?? [],
				plugin,
				inputs,
			};
		},
		catch: () => new BundleError({ code: "input", registration: name }),
	});

const prepareInputs = <R>(
	entries: readonly Entry<R>[],
	{ report, options }: ReturnType<Evaluate>,
	log: Reporter,
	harness: HarnessOptions,
	lockfile: LockedTree | undefined,
) =>
	Effect.gen(function* () {
		const engines = new Map<string, Effect.Success<ReturnType<typeof prepareEngine<R>>>>();
		const decoded = new Map<string, Inputs["settings"]>();
		const managers = [];
		for (const { name, plugin } of entries) {
			const group = report.groups.find((candidate) => candidate.registration === name);
			if (!group?.used) continue;
			const own = options.get(name) ?? {};
			const inputs = yield* projectRunInputs({
				registration: name,
				settings: plugin.settings,
				options: { [name]: own },
				harness,
			}).pipe(
				Effect.mapError(() => new BundleError({ code: "settings", registration: name })),
			);
			yield* Effect.try({
				try: () => {
					log.secrets.remember(plugin.settings, own);
					log.secrets.remember(plugin.settings, inputs.settings);
				},
				catch: () => new BundleError({ code: "settings", registration: name }),
			});
			decoded.set(name, inputs.settings);
			if (plugin.prepareBundle) {
				if (group.lockfile)
					return yield* Effect.fail(
						new BundleError({ code: "input", registration: name }),
					);
				managers.push({
					name,
					plugin,
					inputs,
					routes: report.routes.filter(
						(route) => !route.skipped && route.registration === name,
					),
				});
			} else {
				const engine = yield* prepareEngine(
					name,
					plugin,
					inputs,
					group.lockfile ? lockfile : undefined,
				);
				engines.set(name, engine);
			}
		}
		return { engines, managers, decoded };
	});

function inspectionInput(request: BundleRequest, dryRun: boolean, platforms?: PlatformFilter) {
	// Read accessors with their original receiver on each pass, including after replan.
	return {
		dryRun,
		specs: request.specs,
		ecosystem: request.ecosystem,
		options: request.options,
		capabilities: request.capabilities,
		hostFeatures: request.hostFeatures,
		experimental: request.experimental,
		experimentalPolicy: request.experimentalPolicy,
		experimentalStrict: request.experimentalStrict,
		harness: platforms ? { ...harnessOptions(request.harness), platforms } : request.harness,
		lockfile: request.lockfile,
		replan: request.replan,
	} satisfies Record<Exclude<keyof InspectionRequest, "inputs"> | "lockfile" | "replan", unknown>;
}

const select = <R>(
	entries: readonly Entry<R>[],
	request: BundleRequest,
	evaluate: Evaluate,
	log: Reporter,
	dryRun: boolean,
	platforms?: PlatformFilter,
) =>
	Effect.gen(function* () {
		const input = inspectionInput(request, dryRun, platforms);
		const proposal = evaluate(input);
		const { report } = proposal;
		if (
			report.diagnostics.some(
				(d) => d.severity === "error" && d.code !== "experimental_not_enabled",
			)
		)
			return yield* Effect.fail(
				new BundleError({ code: "input", diagnostics: report.diagnostics }),
			);
		const harness = harnessOptions(input.harness);
		const { engines, managers, decoded } = yield* prepareInputs(
			entries,
			proposal,
			log,
			harness,
			input.lockfile,
		);
		const parsed = new Map<number, PackageSpec>();
		const specs = report.routes.map((route) => {
			const engine = engines.get(route.registration);
			if (!route.skipped && engine) {
				const spec = parse(route, engine.rules, report.default);
				if (spec) parsed.set(route.id, spec);
			}
			return route.skipped || (engine && !parsed.has(route.id))
				? { spec: route.raw, skipped: true as const }
				: route.raw;
		});
		const actual = evaluate({ ...input, specs }, decoded).report;
		if (actual.blocked)
			return yield* Effect.fail(
				new BundleError({ code: "policy", diagnostics: actual.diagnostics }),
			);
		for (const { name, plugin } of managers) {
			if (dryRun && !plugin.metadata.capabilities.includes("plan"))
				return yield* Effect.fail(
					new BundleError({ code: "planning_unsupported", registration: name }),
				);
			// A manager cannot supply the engine resolution and registry defaults
			// that v2 requires, even if its individual files have source URLs.
			if (request.report !== "files")
				return yield* Effect.fail(
					new BundleError({ code: "inventory", registration: name }),
				);
		}
		log.policy(actual.diagnostics);
		for (const [name, engine] of engines) log.selection(name, engine.warnings);
		return { engines, managers, actual, parsed, harness };
	});

type Selection<R> = Effect.Success<ReturnType<typeof select<R>>>;

const openRegistries = <R>(
	{ actual, engines }: Selection<R>,
	cache: Map<string, Registry.Service>,
	log: Reporter,
) =>
	Effect.gen(function* () {
		const caller = yield* Effect.serviceOption(Progress);
		for (const group of actual.groups) {
			const name = group.registration;
			const engine = engines.get(name);
			if (!engine || !group.used || cache.has(name)) continue;
			const backend = yield* engine.plugin.registry(engine.inputs).pipe(
				Effect.provideService(Progress, {
					emit: (event) =>
						Effect.gen(function* () {
							const safe = log.safeProgress(event);
							log.progress(safe, name);
							if (Option.isSome(caller)) yield* caller.value.emit(safe);
						}),
				}),
				Effect.mapError(() => new BundleError({ code: "registry", registration: name })),
			);
			cache.set(name, backend);
		}
	});

const resolveEngines = <R>(
	selection: Selection<R>,
	cache: Map<string, Registry.Service>,
	request: BundleRequest,
	output: ReturnType<typeof checked> & Tool,
	log: Reporter,
) =>
	Effect.gen(function* () {
		const { engines, actual, parsed, harness } = selection;
		if (!parsed.size && !request.lockfile) return;
		yield* openRegistries(selection, cache, log);
		const first = engines.values().next().value;
		if (!first || !actual.default)
			return yield* Effect.fail(new BundleError({ code: "input" }));
		const primary = engines.get(actual.default);
		const ecosystems = {
			default: primary ? primary.rules : registeredRules(actual.default, first.rules),
			of: (id: string) => engines.get(id)?.rules,
		};
		const options = {
			...defaultBundleOptions,
			...output,
			ecosystems,
			registryFallback: harness.registryFallback,
		};
		const specs = [...parsed.values()];
		const lockfile = primary?.lockfile;
		const resolution = yield* (
			lockfile ? planLocked(lockfile, { ...options, specs }) : plan(specs, options)
		).pipe(
			Effect.provideService(Registries, { of: (id) => cache.get(id) }),
			Effect.provide(layerCallbackProgress(log.progress)),
			Effect.mapError(() => new BundleError({ code: "resolution" })),
		);
		const requestIds = [...parsed.keys()];
		while (requestIds.length < resolution.roots.length)
			requestIds.push(actual.routes.length + requestIds.length - parsed.size);
		return { resolution, options, ecosystems, requestIds };
	});

function run<R>(
	entries: readonly Entry<R>[],
	evaluate: Evaluate,
	tool: Tool,
	request: BundleRequest,
) {
	const cache = new Map<string, Registry.Service>();
	const onEvent = typeof request?.onEvent === "function" ? request.onEvent : undefined;
	const log = reporter(onEvent);
	const pass = (input: BundleRequest, dryRun: boolean, platforms?: PlatformFilter) =>
		Effect.gen(function* () {
			const output = { ...checked(input), ...tool };
			const selection = yield* select(entries, input, evaluate, log, dryRun, platforms);
			const { actual } = selection;
			const managers: Effect.Success<ReturnType<typeof prepareManager<R>>>[] = [];
			for (const { name, plugin, inputs, routes } of selection.managers) {
				const manager = yield* prepareManager(
					plugin.prepareBundle,
					name,
					inputs,
					routes,
					dryRun,
					log,
				);
				managers.push(manager);
			}
			const engine = yield* resolveEngines(selection, cache, input, output, log);
			log.resolution(engine?.resolution.warnings);
			const report = {
				dryRun,
				approved: actual.approved,
				warnings: [...log.warnings],
				skipped: actual.routes.flatMap((route) => (route.skipped ? [route.id] : [])),
			};
			if (!engine && !managers.length) return { ...report, files: [], artifacts: [] };
			const windows = dryRun ? false : (yield* Path.Path).sep === "\\";
			const prepared = yield* Effect.try({
				try: () =>
					engine && input.report !== "files"
						? prepareResolved(
								{
									...engine.resolution,
									warnings: engine.resolution.warnings.map(
										({ message, from }) => ({
											message: log.redact(message),
											from: from && log.redact(from),
										}),
									),
								},
								engine.options,
								windows,
								log.secrets.checks,
							)
						: prepareFileBundle(
								{ ...output, managers, engine },
								windows,
								log.secrets.checks,
							),
				catch: () => new BundleError({ code: "inventory" }),
			});
			const files = log.files(prepared.files, input.report === "files");
			if (!files) return yield* Effect.fail(new BundleError({ code: "inventory" }));
			const artifacts = dryRun
				? []
				: yield* prepared.write.pipe(
						Effect.provideService(Registries, { of: (id) => cache.get(id) }),
						Effect.provide(layerCallbackProgress(log.progress)),
						Effect.mapError(() => new BundleError({ code: "output" })),
					);
			return {
				...report,
				files,
				artifacts: artifacts.map(log.redact),
				warnings: [...log.warnings],
			};
		});
	const program = Effect.gen(function* () {
		if (!request.replan) return yield* pass(request, request.dryRun === true);
		const preview = yield* pass(request, true);
		const platforms = request.replan(preview);
		if (!platforms && request.dryRun) return preview;
		log.beginNextPass();
		return yield* pass(request, request.dryRun === true, platforms);
	}).pipe(Effect.scoped);
	// The runner attaches its AbortSignal after the first synchronous turn.
	// Join all scoped cleanup, but keep any defects during interruption on
	// the child instead of attaching private errors to the caller's cause.
	return Effect.andThen(
		Effect.yieldNow,
		Effect.acquireUseRelease(Effect.forkChild(program), Fiber.join, Fiber.interrupt),
	).pipe(
		Effect.catchDefect(() => Effect.fail(new BundleError({ code: "input" }))),
		Effect.onExit((exit) =>
			Effect.sync(() => {
				if (Exit.isSuccess(exit)) onEvent?.({ kind: "result", report: exit.value });
				else if (Cause.hasInterrupts(exit.cause)) onEvent?.({ kind: "cancelled" });
				else
					onEvent?.({
						kind: "error",
						error: Option.getOrElse(
							Cause.findErrorOption(exit.cause),
							() => new BundleError({ code: "input" }),
						),
					});
			}),
		),
	);
}

export function execution<R>(
	registrations: readonly Registration[],
	evaluate: Evaluate,
	tool: Tool,
) {
	// oxlint-disable-next-line typescript/consistent-type-assertions -- Each hook receives only the settings decoded from its own declaration. Erasing the heterogeneous tuple loses that correlation and its service union.
	const entries = registrations as readonly Entry<R>[];
	function bundle(
		request: BundleRequest & { dryRun: true },
	): Effect.Effect<BundleReport, BundleError, Exclude<R, Scope.Scope>>;
	function bundle(
		request: BundleRequest,
	): Effect.Effect<BundleReport, BundleError, Exclude<R, Scope.Scope> | Storage>;
	function bundle(
		request: BundleRequest,
	): Effect.Effect<BundleReport, BundleError, Exclude<R, Scope.Scope> | Storage> {
		return Effect.suspend(() => run(entries, evaluate, tool, request));
	}
	return bundle;
}
