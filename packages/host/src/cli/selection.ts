import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { Ecosystems, LockedInput, PackageSpec, PlatformFilter } from "@packall/core";
import {
	InvalidInputFileError,
	allPlatforms,
	ecosystemOf,
	makeEcosystems,
	specEcosystem,
} from "@packall/core";
import type { Surface } from "./command.js";
import type { Config } from "./config.js";
import type { configure } from "./configuration.js";
import { approvals } from "./input/experimental.js";
import { collectInput, dedupe } from "./input/specs.js";
import type { ResolvedInput } from "./input/specs.js";
import type { BundleCommandInput } from "./plugin.js";
import { invokedExperimental } from "./plugin.js";

type Run = Effect.Success<ReturnType<typeof configure>>;

const prepare = <R>(
	command: BundleCommandInput<R>,
	run: Run,
	platforms: PlatformFilter,
	files?: ReadonlyMap<string, ResolvedInput>,
) =>
	Effect.gen(function* () {
		const { prod, requestTimeoutMs, retries, registryFallback } = run.resolved.harness;
		const harness = { prod, requestTimeoutMs, retries, registryFallback, platforms };
		const candidates = command.ecosystems.filter(
			(entry) => !run.candidates || run.candidates.has(entry.id),
		);
		const entries = yield* Effect.forEach(candidates, (entry) =>
			Effect.gen(function* () {
				const file = files?.get(entry.id);
				const prepared = yield* entry.prepare({
					primary: run.primary,
					harness,
					options: { [entry.id]: run.resolved.plugins[entry.id] },
					lockfile: file?.lockfile,
					fileSettings: file?.fileSettings,
				});
				return { ...prepared, id: entry.id };
			}),
		);
		const [first, ...others] = entries;
		if (!first) throw new Error("No engines registered");
		const all = makeEcosystems(
			first.rules,
			others.map((entry) => entry.rules),
		);
		// Input lists and overwrite selectors use the same aliases as positional specs.
		// Keep the canonical rule objects so an alias never creates a second owner.
		const ecosystems: Ecosystems = {
			default: ecosystemOf(run.primary, all),
			of: (id) => all.of(run.names.get(id) ?? id),
		};
		return { entries, ecosystems };
	});

function inputFor(run: Run, id: string): Config | undefined {
	const source = run.files.get(id);
	if (id === run.primary) {
		// The primary reader also handles typed specs, lists and empty-input help.
		if (source || !run.files.size || run.config.specs.length || run.config.specFile.length)
			return run.config;
		return;
	}
	if (!source) return;
	return {
		...run.config,
		specs: [],
		specFile: [],
		file: Option.fromUndefinedOr(source.file),
		lockfile: source.lockfile ?? "detect",
	};
}

export const readInputs = <R>(
	command: BundleCommandInput<R>,
	run: Run,
	interactive: boolean,
	warn: (message: string) => void,
) =>
	Effect.gen(function* () {
		const { ecosystems } = yield* prepare(command, run, allPlatforms);
		const files = new Map<string, ResolvedInput>();
		const specs: PackageSpec[] = [];
		const fromFile = new Set<PackageSpec>();
		let typed: readonly PackageSpec[] = [];
		const primaryFirst = command.ecosystems.toSorted(
			(a, b) => Number(b.id === run.primary) - Number(a.id === run.primary),
		);
		for (const entry of primaryFirst) {
			const config = inputFor(run, entry.id);
			if (!config) continue;
			const local = { ...ecosystems, default: ecosystemOf(entry.id, ecosystems) };
			const primary = entry.id === run.primary;
			const file = yield* collectInput(
				config,
				interactive,
				local,
				[entry, ...command.ecosystems.filter((other) => other !== entry)],
				primary || !entry.registrySetting
					? warn
					: (message) =>
							warn(
								message.replace(
									/(^|\s)--registry(?=\s|$)/g,
									`$1--${entry.id}:registry`,
								),
							),
				run.gated,
			).pipe(
				Effect.mapError((error) => {
					if (primary || !(error instanceof InvalidInputFileError)) return error;
					const reason = error.reason.replace(
						/(^|\s)--(file|lockfile)(?=$|[\s.,)])/g,
						`$1--${entry.id}:$2`,
					);
					return reason === error.reason
						? error
						: new InvalidInputFileError(error.path, reason, { cause: error });
				}),
			);
			if (primary) typed = file.typed;
			if (Option.isSome(config.file)) files.set(entry.id, file);
			for (const spec of file.specs) {
				const routed = primary ? spec : { ...spec, ecosystem: entry.id };
				specs.push(routed);
				if (file.fromFile.includes(spec)) fromFile.add(routed);
			}
		}
		return { files, typed, specs: dedupe(specs), fromFile };
	});

type Inputs = Effect.Success<ReturnType<typeof readInputs>>;

function applies(spec: PackageSpec, ecosystems: Ecosystems) {
	const { condition } = spec;
	if (condition === undefined) return true;
	const rules = ecosystemOf(specEcosystem(spec, ecosystems), ecosystems);
	return rules.environments().some((env) => rules.conditionHolds(condition, env));
}

export const select = <R>(
	command: BundleCommandInput<R>,
	surface: Surface,
	run: Run,
	input: Inputs,
	platforms: PlatformFilter,
) =>
	Effect.gen(function* () {
		const { entries, ecosystems } = yield* prepare(command, run, platforms, input.files);
		const skipped = input.specs.filter(
			(spec) => input.fromFile.has(spec) && !applies(spec, ecosystems),
		);
		const specs = input.specs.filter((spec) => !skipped.includes(spec));
		const locks: LockedInput[] = entries.flatMap((entry) => {
			const file = input.files.get(entry.id);
			return entry.lockfile
				? {
						ecosystem: entry.id,
						lockfile: entry.lockfile,
						declared: file?.declared,
						resolvesFresh: file?.resolvesFresh === true,
					}
				: [];
		});
		const { experimental, experimentalPolicy } = run.resolved.harness;
		const selectors = [...experimental, ...invokedExperimental(command)];
		if (run.maskedSelector) selectors.push("<redacted>");
		const { report } = surface.evaluate(
			{
				ecosystem: run.primary,
				specs: specs.map((spec) => specEcosystem(spec, ecosystems) + ":" + spec.raw),
				inputs: locks.map((lock) => ({ kind: "lockfile", registration: lock.ecosystem })),
				options: run.resolved.plugins,
				experimental: selectors,
				experimentalPolicy,
				experimentalStrict: run.config.experimentalStrict ?? false,
			},
			new Map(entries.map((entry) => [entry.id, entry.settings])),
		);
		const warnings = yield* approvals(report, selectors, command, surface.features);
		const referenced = new Set(
			report.groups.flatMap((group) => (group.used ? group.registration : [])),
		);
		const used = entries.filter((entry) => referenced.has(entry.id));
		return { specs, skipped, ecosystems, locks, report, used, referenced, warnings };
	});
