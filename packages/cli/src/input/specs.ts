import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type { Command } from "effect/unstable/cli";

import type { Ecosystems, LockedTree, PackageSpec } from "@packall/core";
import { InputFileKind, parseSpecs, readInputFile, readSpecFile } from "@packall/core";
import type { Config, Program } from "../config.js";
import { cliConfig } from "../configs/cli.config.js";
import { ecosystemsFor } from "../ecosystems.js";
import { pluralize } from "../format.js";
import { quoteArgument, relativeToCwd } from "../summary.js";
import { Tty } from "../tty.js";
import { pinFromLockfile } from "./lockfile.js";

/** What the run will bundle, once `--file` and `--lockfile` have been settled. */
export type ResolvedInput = {
	readonly specs: ReadonlyArray<PackageSpec>;
	/** The specs given as arguments, apart from those a file supplied. */
	readonly typed: ReadonlyArray<PackageSpec>;
	/** Set when the run is pinned; `specs` is then only for display. */
	readonly lockfile?: LockedTree | undefined;
	/** Echoed path of the lockfile in force, for the reproducible command. */
	readonly lockfilePath?: string | undefined;
	/** Names the accompanying package.json declares, cross-checked against it. */
	readonly declared?: ReadonlyArray<string> | undefined;
	/**
	 * Whether detection had something to decide.
	 *
	 * Only true for a `--file package.json`: that is the one input where a
	 * lockfile could have applied and did not, which is the only case worth
	 * pinning down with `--lockfile off` in the echoed command.
	 */
	readonly detectionRan?: boolean | undefined;
};

/**
 * Merges positional specs with those from `--spec-file` and `--file`, and
 * settles pinning.
 */
export const collectInput = (
	config: Config,
	interactive: boolean,
): Effect.Effect<ResolvedInput, Error, FileSystem.FileSystem | Command.Environment | Tty> =>
	Effect.gen(function* () {
		const tty = yield* Tty;
		const { program = { name: cliConfig.name } } = config;
		const ecosystems = ecosystemsFor(config.ecosystem);
		const typed = dedupe(yield* parseTyped(config.specs, ecosystems));

		const filePath = Option.getOrUndefined(config.file);
		let lockfile: LockedTree | undefined;
		let lockfilePath: string | undefined;
		let declared: ReadonlyArray<string> | undefined;
		let detectionRan = false;
		let fromFile: ReadonlyArray<PackageSpec> = [];

		if (filePath !== undefined) {
			const parsed = yield* readInputFile(filePath, { includeDev: !config.prod }).pipe(
				Effect.catchTag("UnrecognizedInputFileError", () =>
					Effect.fail(unrecognizedFileError(filePath, program, tty)),
				),
			);
			for (const warning of parsed.warnings) {
				tty.write(`  warning: ${warning}\n`);
			}
			fromFile = parsed.specs;

			if (parsed.kind === InputFileKind.Lockfile) {
				lockfile = parsed.lockfile;
				lockfilePath = filePath;
			} else if (parsed.kind === InputFileKind.PackageJson) {
				detectionRan = true;
				const pinned = yield* pinFromLockfile(config, filePath, interactive);
				if (pinned !== null) {
					lockfile = pinned.lockfile;
					lockfilePath = pinned.path;
					declared = parsed.required;
					// The lockfile supersedes the ranges: its roots are the same
					// dependencies, already pinned.
					fromFile = pinned.specs;
				}
			}
		}

		// The two resolution modes cannot be merged into one plan — one reproduces
		// a graph, the other satisfies ranges — so this is refused rather than
		// half-honoured. Refused before a spec file is read, so that a fault in a
		// file this run cannot use is not what gets reported.
		if (lockfile !== undefined && (config.specs.length > 0 || config.specFile.length > 0)) {
			return yield* Effect.fail(
				specsWithLockfileError(
					config,
					lockfilePath,
					Option.getOrUndefined(config.file),
					tty,
				),
			);
		}

		const listed = yield* Effect.forEach(config.specFile, (specFile) =>
			readSpecFile(specFile, ecosystems),
		);
		const collected = [...typed, ...listed.flat(), ...fromFile];

		yield* failWith(foreignSpecsError(collected, program));

		if (collected.length === 0) {
			const { name } = program;
			return yield* Effect.fail(
				new Error(
					"Nothing to bundle.\n" +
						`  Pass one or more specs:  ${name} react@18 lodash\n` +
						`  or point at a file:      ${name} --file package.json\n` +
						`  See \`${name} --help\` for everything else.`,
				),
			);
		}

		return { specs: dedupe(collected), typed, lockfile, lockfilePath, declared, detectionRan };
	});

/** The specs given as arguments, or a failure that names each one that is not a spec. */
const parseTyped = (
	raws: ReadonlyArray<string>,
	ecosystems: Ecosystems,
): Effect.Effect<ReadonlyArray<PackageSpec>, Error> => {
	const { specs, errors } = parseSpecs(raws, ecosystems);
	if (errors.length === 0) return Effect.succeed(specs);

	return Effect.fail(
		new Error(
			`${errors.length} invalid spec(s):\n` +
				errors.map((error) => `    ${error.message}`).join("\n"),
		),
	);
};

/**
 * Refuses a `--file` that is neither of the files it reads. A list of specs is
 * the likely one, so the message gives the command that reads a list.
 */
const unrecognizedFileError = (filePath: string, program: Program, tty: Tty.Service): Error => {
	const shown = quoteArgument(relativeToCwd(filePath, tty));

	return new Error(
		`--file reads a package.json or a lockfile, and ${shown} is neither.\n` +
			`  Read a list of specs with --spec-file:  ${program.name} --spec-file ${shown}`,
	);
};

const failWith = (error: Error | undefined): Effect.Effect<void, Error> =>
	error === undefined ? Effect.void : Effect.fail(error);

/**
 * Refuses specs from an ecosystem a fixed command does not bundle, and points
 * at `packall`, which bundles from all of them. `undefined` when `program`
 * takes every spec in `specs`.
 *
 * `specs` must have been parsed with `program.ecosystem` as the default. A
 * spec carries an `ecosystem` only when it differs from that default, and
 * every spec that carries one is refused.
 */
export const foreignSpecsError = (
	specs: ReadonlyArray<PackageSpec>,
	program: Program,
): Error | undefined => {
	if (program.ecosystem === undefined) return undefined;

	const foreign = specs.filter((spec) => spec.ecosystem !== undefined);
	if (foreign.length === 0) return undefined;

	const raws = foreign.map((spec) => spec.raw);
	return new Error(
		`${program.name} bundles ${program.ecosystem} packages only, and ` +
			`${raws.length === 1 ? "this spec names" : "these specs name"} another ecosystem:\n` +
			raws.map((raw) => `    ${raw}`).join("\n") +
			`\n  Bundle from several ecosystems with ${cliConfig.name}:  ` +
			`${cliConfig.name} ${raws.map(quoteArgument).join(" ")}`,
	);
};

/**
 * Explains why positional specs and a lockfile cannot be one run.
 *
 * Both ways out are given as commands rather than described, because the useful
 * thing at this point is the line to run next — the same reason `--dry-run`
 * prints the command that reproduces it.
 *
 * Which way out comes first depends on how the lockfile got here. `--lockfile
 * off` governs *detection*, so it un-pins a file that was found and does
 * nothing at all to one that was named with `--file`; offering it there would
 * send you round the same error a second time.
 */
export const specsWithLockfileError = (
	config: Pick<Config, "specs" | "out" | "program"> & Partial<Pick<Config, "specFile">>,
	lockfilePath: string | undefined,
	filePath: string | undefined,
	tty: Tty.Service,
): Error => {
	const { specFile = [] } = config;
	const specs = [
		...config.specs.map(quoteArgument),
		...specFile.flatMap((file) => ["--spec-file", quoteArgument(relativeToCwd(file, tty))]),
	].join(" ");
	const out = relativeToCwd(config.out, tty);
	const name = config.program?.name ?? cliConfig.name;
	const separately = `${name} ${out === "." ? "" : `--out ${quoteArgument(out)} `}${specs}`;
	const named = lockfilePath !== undefined && lockfilePath === filePath;

	const fresh = (target: string): string => `${name} --file ${target} --lockfile off ${specs}`;

	const ways: ReadonlyArray<readonly [string, string]> = named
		? [
				["Bundle the specs on their own", separately],
				["Or resolve everything from ranges", fresh("<package.json>")],
			]
		: [
				[
					"Resolve everything from ranges",
					fresh(quoteArgument(relativeToCwd(filePath ?? "<package.json>", tty))),
				],
				["Or bundle the specs on their own", separately],
			];

	// The commands line up under each other, which is the whole reason to pad:
	// two long `packall …` lines starting at different columns are hard to
	// compare at a glance. The colon travels with its label rather than being
	// pushed out to the padding column.
	const width = Math.max(...ways.map(([label]) => label.length)) + 1;

	// Named individually when there is one, counted when there are several — the
	// full list is already in both commands below, and repeating a dozen specs
	// here would push the sentence off the terminal. A spec file's are not
	// counted, because the conflict is reported without reading it.
	const subject =
		specFile.length > 0
			? "the other specs"
			: config.specs.length === 1
				? specs
				: `those ${pluralize(config.specs.length, "spec")}`;

	return new Error(
		"Cannot combine specs with a lockfile.\n" +
			`  ${relativeToCwd(lockfilePath ?? "The lockfile", tty)} pins a complete dependency graph, ` +
			`so resolving ${subject}\n` +
			"  alongside it would mix pinned and freshly-resolved versions in one bundle.\n\n" +
			ways.map(([label, command]) => `  ${`${label}:`.padEnd(width)}  ${command}`).join("\n"),
	);
};

const dedupe = (specs: ReadonlyArray<PackageSpec>): ReadonlyArray<PackageSpec> => {
	const seen = new Set<string>();
	const out: Array<PackageSpec> = [];
	for (const spec of specs) {
		const key = `${spec.ecosystem ?? ""}|${spec.name}|${JSON.stringify(spec.selector)}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(spec);
	}
	return out;
};
