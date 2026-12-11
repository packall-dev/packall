import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import type {
	BundleContext,
	BundleResult,
	Ecosystems,
	PackageSpec,
	PlatformFilter,
} from "@packall/core";
import {
	allPlatforms,
	bundleResolved,
	formatPlatformFilter,
	formatSpec,
	Layout,
	layerCallbackProgress,
	layerRegistries,
	makeEcosystems,
	plan,
	PlatformThresholdError,
	planLocked,
	specEcosystem,
	splitEcosystemPrefix,
} from "@packall/core";
import type { Config } from "./config.js";
import { cliConfig } from "./configs/cli.config.js";
import { ForceMode } from "./enums/force-mode.js";
import { describeFailure, exitCodeOf, failureDocument } from "./failure.js";
import { redactCredentials, redactText } from "./format.js";
import { InputError } from "./input/input-error.js";
import { parsePlatforms } from "./input/platforms.js";
import { collectInput } from "./input/specs.js";
import type { RunOutputs } from "./outputs.js";
import { existingOutputs, replacedArtifacts, SkipReason } from "./outputs.js";
import type { BundleCommandInput, RegistryBackend } from "./plugin.js";
import { defaultPlugin, ownedDescriptors, usedEcosystems } from "./plugin.js";
import { chooseLayout } from "./prompts/layout.js";
import { resolveOverwrites, parseForce } from "./prompts/overwrite.js";
import { choosePlatforms } from "./prompts/platforms.js";
import { ProgressRenderer } from "./renderer.js";
import {
	errorTag,
	flagArguments,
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
	backends: ReadonlyArray<RegistryBackend>,
	warnings: ReadonlyArray<string>,
): void => {
	if (config.json) return;
	for (const warning of warnings) tty.write(`  warning: ${warning}\n`);
	if (config.quiet) return;
	for (const note of backends.flatMap((backend) => backend.notes ?? [])) {
		tty.write(`  ${note}\n`);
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

/**
 * Runs `command` with the flags in `config`. Its plugins supply each
 * ecosystem's rules and its registry backend.
 */
export const run = <Requirements>(config: Config, command: BundleCommandInput<Requirements>) => {
	// A spec with no prefix, and a lockfile's packages, belong to this plugin's
	// ecosystem.
	const primary = defaultPlugin(command, config.ecosystem);
	const others = command.ecosystems.filter((plugin) => plugin !== primary);
	// `fileSettings` is what `--file` said, which only the default reads.
	const ecosystemsFor = (platforms: PlatformFilter, fileSettings?: ReadonlyArray<unknown>) =>
		makeEcosystems(
			primary.ecosystem({ config, platforms, fileSettings }),
			others.map((plugin) => plugin.ecosystem({ config, platforms })),
		);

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
		const tty = yield* Tty;
		// Two questions, not one. `interactive` is about the output stream — may
		// the renderer repaint a line — and `canPrompt` is about the input one.
		// A browser terminal answers yes and no; `< /dev/null` answers no and no.
		const interactive = tty.isInteractive && !config.json;
		const canPrompt = interactive && tty.canPrompt;
		const renderer = new ProgressRenderer({
			interactive,
			quiet: config.quiet || config.json,
			write: tty.write,
			columns: tty.columns,
			// So the preflight line can count towards its deadline rather than just
			// counting: the point of the number is that the wait has an end.
			preflightTimeoutMs: primary.preflightTimeoutMs(config.timeout),
		});
		activeRenderer = renderer;

		// Under `--json` the files' warnings go in the document, not on stderr.
		const inputWarnings: Array<string> = [];
		earlyWarnings = inputWarnings;
		const input = yield* collectInput(
			config,
			canPrompt,
			ecosystemsFor(allPlatforms),
			[primary, ...others],
			config.json ? (warning) => void inputWarnings.push(warning) : undefined,
		);
		const { fileSettings } = input;
		const platforms = yield* parsePlatforms(config.platform, command.ecosystems);
		const runEcosystems = ecosystemsFor(platforms, fileSettings);
		// A requirement a file lists applies only where its condition can hold,
		// and is skipped where it holds in none of the run's environments.
		const skippedIn = (ecosystems: Ecosystems) =>
			input.fromFile.filter((spec) => {
				const { condition } = spec;
				if (condition === undefined) return false;
				const rules = ecosystems.of(specEcosystem(spec, ecosystems));
				return (
					rules !== undefined &&
					!rules
						.environments()
						.some((environment) => rules.conditionHolds(condition, environment))
				);
			});
		const applyingIn = (ecosystems: Ecosystems) => {
			const skippedThere = skippedIn(ecosystems);
			return input.specs.filter((spec) => !skippedThere.includes(spec));
		};
		const skipped = skippedIn(runEcosystems);
		const specs = applyingIn(runEcosystems);
		const threshold = Option.getOrUndefined(config.platformThreshold);
		if (threshold !== undefined && threshold < 0) {
			return yield* Effect.fail(
				new InputError(
					`--platform-threshold takes a number of megabytes, 0 or more, and was given ${threshold}. ` +
						"Pass 0 to keep every platform without a limit.",
				),
			);
		}

		// Each ecosystem the input names fetches from a registry backend of its
		// own, and only those backends are built. A lockfile's packages are the
		// default's.
		const referenced = usedEcosystems(
			command,
			config.ecosystem,
			specs.map((spec) => spec.ecosystem),
			input.lockfile !== undefined,
		);
		const used = command.ecosystems.filter((plugin) => referenced.has(plugin.id));

		// A `--registry` value belongs to the ecosystem its prefix names, and to
		// the run's default without one.
		const registries = config.registry.map((value) => {
			const { ecosystem, text } = splitEcosystemPrefix(value, ecosystemsFor(allPlatforms));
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

		const backends = yield* Effect.forEach(used, (plugin) =>
			Effect.map(
				plugin.backend({
					config,
					platforms,
					...(plugin === primary ? { fileSettings } : {}),
					registries: registries.flatMap(({ id, text }) =>
						id === plugin.id ? text : [],
					),
				}),
				(backend) => ({ id: plugin.id, ...backend }),
			),
		);

		// Printed here rather than collected for the summary, and the difference
		// matters: these are configuration problems known *before* any work starts,
		// and the run they affect most is the one that dies at the preflight two
		// seconds from now — which never reaches a summary. Nothing is drawing yet,
		// so this cannot interleave with the progress line.
		const configured = [...backends.flatMap((backend) => backend.warnings), ...unused];
		earlyWarnings = [...inputWarnings, ...configured];
		printBeforeWork(tty, config, backends, configured);
		const noteSkipped = (skippedSpecs: ReadonlyArray<PackageSpec>) => {
			if (config.json) return;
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
			concurrency: Math.max(1, config.concurrency),
			registryFallback: config.registryFallback,
			layout: Option.getOrElse(config.layout, (): Layout => Layout.PerSpec),
			outDir: config.out,
			archiveName: Option.getOrUndefined(config.archiveName),
			dryRun: config.dryRun,
			verifyIntegrity: config.verify,
			platformThreshold: Option.getOrUndefined(config.platformThreshold),
			// Settled properly by `resolveOverwrites` once the resolution is known;
			// this is only the starting point.
			force: parseForce(config.force, config.forceSpec).global === ForceMode.All,
			toolVersion: cliConfig.version,
		};

		const infrastructure = Layer.mergeAll(
			layerRegistries(
				Object.fromEntries(backends.map((backend) => [backend.id, backend.layer])),
			),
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
		const runPlan = (current: BundleContext) =>
			input.lockfile === undefined
				? plan(applyingIn(current.ecosystems), current)
				: planLocked(input.lockfile, {
						...current,
						declared: input.declared,
						resolvesFresh: input.resolvesFresh === true,
						specs: applyingIn(current.ecosystems),
					});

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
			const narrowed =
				chosen.platforms === platforms
					? options
					: { ...options, ecosystems: ecosystemsFor(chosen.platforms, fileSettings) };
			const resolution = narrowed === options ? first : yield* runPlan(narrowed);
			skippedLater = skippedIn(narrowed.ecosystems).filter((spec) => !skipped.includes(spec));
			planWarnings = resolution.warnings.map((warning) => warning.message);

			const layout = yield* chooseLayout(resolution, config, narrowed.layout, canPrompt);
			settled = { ...narrowed, layout };
			const overwrite = yield* resolveOverwrites(resolution, settled, config, canPrompt);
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

		yield* Effect.sync(() => {
			if (config.json) {
				tty.writeOut(
					`${toJson(
						result,
						settled,
						Date.now() - startedAt,
						[...earlyWarnings, ...renderer.collectedWarnings, ...runWarnings],
						outputs,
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
					pinnedBy:
						input.lockfile === undefined || input.lockfilePath === undefined
							? undefined
							: {
									path: input.lockfilePath,
									format: input.lockfile.format,
									lockfileVersion: input.lockfile.lockfileVersion,
									importer: input.lockfile.importer,
									unpinnedSpecs: specs.length,
								},
					echo: {
						program: config.program?.name,
						companion:
							command.companion === undefined
								? undefined
								: { program: command.companion, ecosystem: primary.id },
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
						lockfile: lockfileEcho(config, input.lockfilePath, tty),
						skipLockfile: input.lockfile === undefined && input.detectionRan === true,
						layout: settled.layout,
						outDir: settled.outDir,
						platforms: formatPlatformFilter(settledPlatforms),
						platformThreshold: Option.getOrUndefined(config.platformThreshold),
						ecosystemFlags: flagArguments(
							ownedDescriptors(command),
							config.ecosystemFlags,
							tty,
						),
						allVersions: settled.allVersions,
						maxVersions: Option.getOrUndefined(config.maxVersions),
						includePrerelease: settled.includePrerelease,
						verify: settled.verifyIntegrity,
						force: parseForce(config.force, config.forceSpec).global,
						forceSpecs: parseForce(config.force, config.forceSpec).specs,
						registries: registries.map(({ shown }) => shown),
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
			Effect.gen(function* () {
				const tty = yield* Tty;
				// A refusal names the narrowings beside `--platform` that only the
				// plugins know.
				const shown =
					error instanceof PlatformThresholdError
						? error.withNarrowings(narrowingsFor(command, error.files.ecosystems))
						: error;
				if (config.json) {
					const warnings = [
						...planWarnings,
						...earlyWarnings,
						...(activeRenderer?.collectedWarnings ?? []),
					];
					tty.write(`${failureDocument(describeFailure(shown, tty), warnings)}\n`);
				} else {
					tty.write(`\n${formatError(shown)}\n`);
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
