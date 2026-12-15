import { GlobalFlag, TerminalCapabilities } from "effect/cli";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import type { BundleContext, BundleResult, PackageSpec } from "@packall/core";
import {
	bundleResolved,
	formatPlatformFilter,
	formatSpec,
	Layout,
	layerCallbackProgress,
	Registries,
	type Registry,
	plan,
	PlatformThresholdError,
	planWithLocks,
	specEcosystem,
	splitEcosystemPrefix,
} from "@packall/core";
import { Transport } from "@packall/plugin";
import type { Parsed, Surface } from "./command.js";
import type { Config } from "./config.js";
import { configure } from "./configuration.js";
import { USER_AGENT } from "./constants.js";
import { ForceMode } from "./enums/force-mode.js";
import { describeFailure, exitCodeOf, failureDocument, redactFailureText } from "./failure.js";
import { redactCredentials, redactText } from "./format.js";
import type { HelpSource } from "./help.js";
import { validateNumbers } from "./input/numbers.js";
import { parsePlatforms } from "./input/platforms.js";
import { resolveModes } from "./modes.js";
import type { RunOutputs } from "./outputs.js";
import { existingOutputs, replacedArtifacts, SkipReason } from "./outputs.js";
import type { BundleCommandInput } from "./plugin.js";
import { defaultPlugin, invokedExperimental } from "./plugin.js";
import { chooseLayout } from "./prompts/layout.js";
import { planOverwrites, parseForce } from "./prompts/overwrite.js";
import { choosePlatforms } from "./prompts/platforms.js";
import { ProgressRenderer } from "./renderer.js";
import { readInputs, select } from "./selection.js";
import {
	errorTag,
	formatError,
	leftOutNotes,
	platformWarning,
	relativeToCwd,
	shownPath,
	toJson,
	toText,
} from "./summary.js";
import { Tty } from "./tty.js";

/**
 * Writes what the backends learned while they were configured: each warning,
 * unless the run prints JSON, which reports them in its document, and each
 * note unless the run is quiet or prints JSON.
 */
const printBeforeWork = (
	tty: Tty.Service,
	config: Config,
	backends: ReadonlyArray<{ notes: readonly string[] }>,
): void => {
	if (config.json || config.quiet) return;
	for (const note of backends.flatMap((backend) => backend.notes ?? [])) {
		tty.write(`  ${redactText(note)}\n`);
	}
};

/**
 * Writes the result of a run to stdout: the path of each artifact it wrote or
 * replaced, one to a line. Kept outputs and a dry run's plan are not results.
 */
const printArtifactPaths = (tty: Tty.Service, result: BundleResult, absolute: boolean): void => {
	for (const artifact of result.artifacts) {
		tty.writeOut(`${shownPath(artifact.path, tty, absolute)}\n`);
	}
};

// Browser transports strip the header before fetch to avoid a CORS preflight.
const identify = (transport: Transport.Service): Transport.Service => ({
	...transport,
	layerFor: (options) =>
		Layer.effect(HttpClient.HttpClient)(
			Effect.map(HttpClient.HttpClient, (client) =>
				HttpClient.mapRequest(
					client,
					HttpClientRequest.setHeader("user-agent", USER_AGENT),
				),
			),
		).pipe(Layer.provide(transport.layerFor(options))),
});

export const run = <R>(parsed: Parsed, command: BundleCommandInput<R>, surface: Surface) =>
	Effect.flatMap(Tty, (tty) => {
		const modes = resolveModes(parsed, tty);
		return bundle(parsed, command, surface, tty, modes).pipe(
			Effect.provideService(TerminalCapabilities.TerminalCapabilities, modes.capabilities),
			Effect.scoped,
		);
	});

// Keep verbose written receipts separate from preflight policy warnings.
function receiptNotices(
	command: BundleCommandInput<unknown>,
	result: BundleResult,
	approved: readonly string[],
) {
	return Effect.gen(function* () {
		if (command.default === undefined || result.artifacts.length === 0) return [];
		const level = Option.flatten(yield* Effect.serviceOption(GlobalFlag.LogLevel));
		if (!Option.contains(level, "All")) return [];
		const notices: string[] = [];
		for (const { id, verboseReceiptNotice } of command.ecosystems) {
			if (
				verboseReceiptNotice &&
				approved.includes(id) &&
				result.resolution.packages.some((pkg) => pkg.ecosystem === id)
			)
				notices.push(verboseReceiptNotice);
		}
		return notices;
	});
}

const bundle = <R>(
	parsed: Parsed,
	command: BundleCommandInput<R>,
	surface: Surface,
	tty: Tty.Service,
	{ json, capabilities }: ReturnType<typeof resolveModes>,
) => {
	// Held outside the workflow so the failure path can reach it. The live
	// progress line has to be cleared and its timer stopped before an error is
	// printed, or the animation repaints over the first line of the message.
	let activeRenderer: ProgressRenderer | undefined;
	// The warnings known before any work starts, which a failed `--json` run
	// reports beside its error, as it cannot reach the summary that holds them.
	let earlyWarnings: ReadonlyArray<string> = [];
	// What the final plan warned about, which a failure while writing still reports.
	let planWarnings: ReadonlyArray<string> = [];

	return Effect.gen(function* () {
		yield* validateNumbers(parsed);
		const configured = yield* configure(parsed, command, surface, tty);
		const { config } = configured;

		const consent = parseForce(config.force, config.forceSpec);
		const primary = defaultPlugin(command, config.ecosystem);
		// Under `--json` the flag's and the files' warnings go in the document
		// rather than on stderr.
		const startWarnings: Array<string> = [];
		earlyWarnings = startWarnings;
		const warn = (warning: string) => {
			if (json) startWarnings.push(warning);
			else tty.write(`  warning: ${redactText(warning)}\n`);
		};
		// A notice is about the bundle, so a failed run's document leaves it out.
		const notices: Array<string> = [];
		const announce = (plugins: ReadonlyArray<HelpSource>) => {
			for (const { help } of plugins) {
				const notice = `${help.name} support is experimental. Check that the bundle installs offline before you rely on it.`;
				if (json) notices.push(notice);
				else tty.write(`  notice: ${notice}\n`);
			}
		};

		const invoked = invokedExperimental(command);
		announce(command.ecosystems.filter((plugin) => invoked.includes(plugin.id)));
		const { canPrompt } = capabilities;
		const renderer = new ProgressRenderer({
			interactive: capabilities.canAnimate,
			quiet: config.quiet || json,
			write: tty.write,
			columns: tty.columns,
			// So the preflight line can count towards its deadline rather than just
			// counting: the point of the number is that the wait has an end.
			preflightTimeoutMs: primary.preflightTimeoutMs(config.timeout),
		});
		activeRenderer = renderer;

		const input = yield* readInputs(command, configured, canPrompt, warn);
		const platforms = yield* parsePlatforms(config.platform, command.ecosystems);
		const initial = yield* select(command, surface, configured, input, platforms);
		const { skipped, ecosystems: runEcosystems, referenced } = initial;
		const source = input.files.get(primary.id);
		const extras = [...configured.echo];
		for (const [id, file] of input.files) {
			const path = configured.files.get(id)?.file;
			if (id === primary.id || !path) continue;
			extras.push("--" + id + ":file", relativeToCwd(path, tty));
			if (file.lockfilePath && file.lockfilePath !== path)
				extras.push("--" + id + ":lockfile", relativeToCwd(file.lockfilePath, tty));
			else if (file.detectionRan && !file.lockfile)
				extras.push("--" + id + ":lockfile", "off");
		}
		// A `--registry` value belongs to the ecosystem its prefix names, and to
		// the run's default without one.
		const registries = config.registry.map((value) => {
			const { ecosystem, text } = splitEcosystemPrefix(value, runEcosystems);
			// What the terminal shows of it: a URL's credentials never print.
			const shown = redactCredentials(value);
			return { text, shown, id: ecosystem?.id ?? primary.id };
		});
		const unusedRegistries = registries.flatMap(({ id, shown }) =>
			referenced.has(id)
				? []
				: `--registry ${shown} is not used: this run bundles no ${id} package.`,
		);
		// A platform only another ecosystem reads narrows nothing in a run that
		// bundles none of that ecosystem's packages.
		const unusedPlatforms = (platforms._tag === "All" ? [] : (platforms.raw ?? [])).flatMap(
			(value) => {
				const readers = command.ecosystems.filter(
					(plugin) => plugin.readsPlatform?.(value) === true,
				);
				return readers.some((plugin) => referenced.has(plugin.id))
					? []
					: `--platform ${value} is not used: this run bundles no ${readers.map((plugin) => plugin.id).join(" or ")} package.`;
			},
		);
		const unused = [...unusedRegistries, ...unusedPlatforms];

		const transport = yield* Effect.serviceOption(Transport);
		const registriesById = new Map<string, Registry.Service>();
		const reported = new Set<string>();
		const open = (selection: typeof initial) =>
			Effect.gen(function* () {
				const pending = selection.used.filter((entry) => !registriesById.has(entry.id));
				const print = (messages: readonly string[]) => {
					for (const message of messages)
						if (!reported.has(message)) {
							reported.add(message);
							warn(message);
						}
				};
				print(selection.warnings);
				for (const entry of pending) {
					const registry = Option.isSome(transport)
						? Effect.provideService(
								entry.registry,
								Transport,
								identify(transport.value),
							)
						: entry.registry;
					const service = yield* registry.pipe(
						Effect.provide(
							layerCallbackProgress((event) => {
								if (event._tag === "Warning") print([event.message]);
								else renderer.handle(event);
							}),
						),
					);
					registriesById.set(entry.id, service);
				}
				print(selection.used.flatMap((entry) => entry.warnings));
				print(unused);
				printBeforeWork(tty, config, pending);
			});
		yield* open(initial);
		const noteSkipped = (skippedSpecs: ReadonlyArray<PackageSpec>) => {
			if (json) return;
			for (const spec of skippedSpecs) {
				tty.write(
					`  note: ${spec.raw} applies in none of the environments the run resolves for — skipped\n`,
				);
			}
		};
		noteSkipped(skipped);

		const options: BundleContext = {
			ecosystems: runEcosystems,
			allVersions: config.allVersions,
			maxVersions: Option.getOrUndefined(config.maxVersions),
			includePrerelease: config.includePrerelease,
			concurrency: config.concurrency,
			registryFallback: config.registryFallback,
			layout: Option.getOrElse(config.layout, (): Layout => Layout.PerSpec),
			outDir: config.out,
			archiveName: Option.getOrUndefined(config.archiveName),
			dryRun: config.dryRun,
			verifyIntegrity: config.verify,
			platformThreshold: Option.getOrUndefined(config.platformThreshold),
			// Settled properly by `planOverwrites` once the resolution is known;
			// this is only the starting point.
			force: consent.global === ForceMode.All,
			toolVersion: command.toolVersion,
		};

		const infrastructure = Layer.mergeAll(
			Layer.succeed(Registries)({ of: (id) => registriesById.get(id) }),
			layerCallbackProgress((event) => renderer.handle(event)),
		);

		const startedAt = Date.now();

		// What the run actually did, once the prompts have had their say. The
		// summary must report these rather than what was asked for — otherwise
		// answering the layout prompt makes `--json` report the layout you
		// declined, and the echoed command reproduces the wrong run.
		let settled: BundleContext = options;
		let settledPlatforms = platforms;
		let askedAboutSize = false;
		// The files already in `--out` that this run writes, as paths under it.
		let existing: ReadonlySet<string> = new Set();
		// The requirements the platforms a prompt settles on leave out as well.
		let skippedLater: ReadonlyArray<PackageSpec> = [];

		// One entry point for both graphs, so the platform re-plan below rebuilds
		// the lockfile's and the specs' together, and the pinned one stays pinned.
		// The platforms a prompt settles on can leave out more of a file's specs.

		let selection = initial;
		const runPlan = (current: BundleContext) =>
			selection.locks.length === 0
				? plan(selection.specs, current)
				: planWithLocks(selection.locks, { ...current, specs: selection.specs });

		const result = yield* Effect.gen(function* () {
			const first = yield* runPlan(options);

			// Narrowing changes which packages are in the closure, so the resolution
			// has to be rebuilt rather than filtered. Packuments are already cached
			// by this point, so the second pass costs no extra requests.
			const chosen = yield* choosePlatforms(
				first,
				config,
				platforms,
				options.ecosystems,
				canPrompt,
			);
			settledPlatforms = chosen.platforms;
			askedAboutSize = chosen.askedAboutSize;

			if (chosen.platforms !== platforms) {
				selection = yield* select(command, surface, configured, input, chosen.platforms);
				yield* open(selection);
			}
			const narrowed =
				selection === initial ? options : { ...options, ecosystems: selection.ecosystems };
			const resolution = narrowed === options ? first : yield* runPlan(narrowed);
			skippedLater = selection.skipped.filter((spec) => !skipped.includes(spec));
			planWarnings = resolution.warnings.map((warning) => warning.message);

			const layout = yield* chooseLayout(resolution, config, narrowed.layout, canPrompt);
			settled = { ...narrowed, layout };
			const overwrite = yield* planOverwrites(resolution, settled, consent, canPrompt);
			settled = { ...settled, ...overwrite };
			if (!settled.dryRun) existing = yield* existingOutputs(resolution, settled, tty.path);
			return yield* bundleResolved(resolution, settled);
		}).pipe(Effect.provide(infrastructure));

		renderer.finish();
		noteSkipped(skippedLater);

		const sizeWarning = platformWarning(result.resolution.platformFiles, {
			dryRun: settled.dryRun,
			platformGiven: config.platform.length > 0,
			askedAboutSize,
			narrowings: narrowingsFor(command, result.resolution.platformFiles?.ecosystems ?? []),
		});
		const runWarnings = sizeWarning === undefined ? [] : [sizeWarning];
		const outputs: RunOutputs = {
			replaced: replacedArtifacts(result, settled.outDir, existing, tty.path),
			kept: [...(settled.skipExisting ?? [])].map((file) =>
				tty.path.join(settled.outDir, file),
			),
			skippedSpecs: [...skipped, ...skippedLater].map((spec) => ({
				ecosystem: specEcosystem(spec, settled.ecosystems),
				raw: redactText(spec.raw),
				reason: SkipReason.NoEnvironment,
			})),
		};

		if (json && !settled.dryRun)
			notices.push(...(yield* receiptNotices(command, result, selection.report.approved)));
		yield* Effect.sync(() => {
			if (json) {
				tty.writeOut(
					`${toJson(
						result,
						settled,
						Date.now() - startedAt,
						[
							...notices,
							...earlyWarnings,
							...renderer.collectedWarnings,
							...runWarnings,
						],
						outputs,
						command.default === undefined ? [] : selection.report.approved,
					)}\n`,
				);
				return;
			}
			tty.write(
				toText({
					result,
					options: settled,
					tty,
					elapsedMs: Date.now() - startedAt,
					warnings: [
						...renderer.collectedWarnings,
						...result.resolution.warnings.map((warning) => warning.message),
						...runWarnings,
					],
					notes: leftOutNotes(
						result.resolution.roots,
						settled.ecosystems,
						new Map(
							command.ecosystems.flatMap((plugin) =>
								plugin.help.keepEnvironment === undefined
									? []
									: [[plugin.id, plugin.help.keepEnvironment] as const],
							),
						),
					),
					quiet: config.quiet,
					absolutePaths: config.printAbsolutePath,
					outputs,

					pins: [...input.files.values()].flatMap((file) =>
						!file.lockfile || !file.lockfilePath
							? []
							: {
									path: file.lockfilePath,
									format: file.lockfile.format,
									lockfileVersion: file.lockfile.lockfileVersion,
									importer: file.lockfile.importer,
									unpinnedSpecs:
										selection.locks.length === 1 ? selection.specs.length : 0,
								},
					),
					echo: {
						program: config.program?.name,
						companion:
							command.companion === undefined
								? undefined
								: {
										program: command.companion,
										ecosystem: primary.id,
										experimental: invokedExperimental(command),
									},
						// The features this run bundled from, which are all the
						// echoed run needs.
						experimental: selection.report.required.filter(
							(id) => !invoked.includes(id) && selection.report.approved.includes(id),
						),
						// A fixed command has no flag to echo, and a mixed one needs
						// it only when the run left its default.
						ecosystem:
							command.default === undefined || primary.id === command.default
								? undefined
								: primary.id,
						specs: input.typed.map((spec) => formatSpec(spec, settled.ecosystems)),
						specFiles: config.specFile,
						file: Option.getOrUndefined(config.file),
						prod: config.prod,
						// Echoed as a path rather than as `detect`, so the command
						// reproduces this run from anywhere rather than re-detecting
						// whatever happens to sit beside the package.json there.
						lockfile: lockfileEcho(config, source?.lockfilePath, tty),
						skipLockfile:
							source?.lockfile === undefined && source?.detectionRan === true,
						layout: settled.layout,
						outDir: settled.outDir,
						platforms: formatPlatformFilter(settledPlatforms),
						platformThreshold: Option.getOrUndefined(config.platformThreshold),
						ecosystemFlags: extras,
						allVersions: settled.allVersions,
						maxVersions: Option.getOrUndefined(config.maxVersions),
						includePrerelease: settled.includePrerelease,
						verify: settled.verifyIntegrity,
						force: consent.global,
						forceSpecs: consent.specs,
						registries: config.registry,
						registryFallback: config.registryFallback,
						archiveName: Option.getOrUndefined(config.archiveName),
					},
				}),
			);
			printArtifactPaths(tty, result, config.printAbsolutePath);
		});
	}).pipe(
		Effect.ensuring(Effect.sync(() => activeRenderer?.finish())),
		// Failures are reported in our own vocabulary rather than as a fiber dump.
		// Somebody debugging a proxy at 6pm needs the host name, not a stack trace.
		Effect.catch((error) =>
			Effect.sync(() => {
				// A refusal names the narrowings beside `--platform` that only the
				// plugins know.
				const shown =
					error instanceof PlatformThresholdError
						? error.withNarrowings(narrowingsFor(command, error.files.ecosystems))
						: error;
				if (json) {
					const warnings = [
						...planWarnings,
						...earlyWarnings,
						...(activeRenderer?.collectedWarnings ?? []),
					];
					tty.write(`${failureDocument(describeFailure(shown, tty), warnings)}\n`);
				} else {
					tty.write(`\n${redactFailureText(shown, formatError(shown))}\n`);
				}
				tty.exit(exitCodeOf(shown), errorTag(shown));
			}),
		),
	);
};

/**
 * The ways to narrow a bundle beside `--platform` that the plugins of
 * `ecosystems`, ids of the run's, offer, each a clause naming a flag.
 */
const narrowingsFor = <Requirements>(
	command: BundleCommandInput<Requirements>,
	ecosystems: ReadonlyArray<string>,
): ReadonlyArray<string> =>
	command.ecosystems.flatMap((plugin) =>
		ecosystems.includes(plugin.id) ? (plugin.help.narrowEnvironments ?? []) : [],
	);

/**
 * What `--lockfile` should say in the reproducible command.
 *
 * `undefined` leaves it off entirely — the flag is only worth echoing when it
 * would change the outcome, and a lockfile passed straight to `--file` needs no
 * flag because `--file` already says it.
 */
const lockfileEcho = (
	config: Config,
	lockfilePath: string | undefined,
	tty: Tty.Service,
): string | undefined =>
	lockfilePath !== undefined && lockfilePath !== Option.getOrUndefined(config.file)
		? relativeToCwd(lockfilePath, tty)
		: undefined;
