import type { Command } from "effect/cli";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";

import type { Ecosystems, InputFileOptions, LockedTree, PackageSpec } from "@packall/core";
import {
	InputFileKind,
	makeEcosystems,
	parseSpecs,
	readInputFile,
	readSpecFile,
} from "@packall/core";
import type { Config, Program } from "../config.js";
import { cliConfig } from "../configs/cli.config.js";
import { redactSpecError, redactText } from "../format.js";
import type { CommandHelp } from "../help.js";
import { inputFilesOf } from "../help.js";
import {
	isPortableArgument,
	portableCommand,
	quoteArgument,
	relativeToCwd,
	specArgument,
} from "../summary.js";
import { Tty } from "../tty.js";
import { InputError } from "./input-error.js";
import { parseLockfilePolicy, pinFromLockfile } from "./lockfile.js";

export type ResolvedInput = {
	/**
	 * The specs to resolve. Under a lockfile these are the ones given as
	 * arguments and in spec files, because the lockfile supplies the file's.
	 */
	readonly specs: ReadonlyArray<PackageSpec>;
	/** The specs given as arguments, apart from those a file supplied. */
	readonly typed: ReadonlyArray<PackageSpec>;
	/** Set when a lockfile pins the file. It pins none of `specs`. */
	readonly lockfile?: LockedTree | undefined;
	readonly lockfilePath?: string | undefined;
	/** Names declared by the accompanying manifest and checked against the lockfile. */
	readonly declared?: ReadonlyArray<string> | undefined;
	/**
	 * Whether `--lockfile off` would resolve the file's version ranges instead
	 * of `lockfile`: true for a manifest that names specs, false for a lockfile
	 * passed by itself and for a manifest read only through its lockfile.
	 */
	readonly resolvesFresh?: boolean | undefined;
	/** Set for a lockable manifest. Without a pin, the echoed command uses `--lockfile off`. */
	readonly detectionRan?: boolean | undefined;
	/**
	 * What `--file`, and the lockfile that pins it, said that only the default
	 * ecosystem reads: the file's own `settings`, then its lockfile's.
	 */
	readonly fileSettings: ReadonlyArray<unknown>;
	/** The specs of `specs` the file supplied. */
	readonly fromFile: ReadonlyArray<PackageSpec>;
};

/**
 * Merges positional specs with those from `--spec-file` and `--file`, and
 * settles pinning. `ecosystems` parse the specs and read the file. `help`, the
 * default ecosystem's first, names the files the default reads when `--file`
 * is none of them, and the other ecosystems that read it. `warn` receives
 * each warning the files raise as it is read, and prints it by default. A
 * command a refusal suggests enables each ecosystem of `gated` it bundles from.
 */
export const collectInput = (
	config: Config,
	interactive: boolean,
	ecosystems: Ecosystems,
	help: CommandHelp,
	warn?: (warning: string) => void,
	gated: ReadonlyArray<string> = [],
): Effect.Effect<
	ResolvedInput,
	Error,
	FileSystem.FileSystem | Path.Path | Command.Environment | Tty
> =>
	Effect.gen(function* () {
		const tty = yield* Tty;
		const report =
			warn ?? ((warning: string) => tty.write(`  warning: ${redactText(warning)}\n`));
		const { program = { name: cliConfig.name } } = config;
		const typed = dedupe(yield* parseTyped(config.specs, ecosystems));

		const filePath = Option.getOrUndefined(config.file);
		let lockfile: LockedTree | undefined;
		let lockfilePath: string | undefined;
		let declared: ReadonlyArray<string> | undefined;
		let detectionRan = false;
		let resolvesFresh = false;
		let fromFile: ReadonlyArray<PackageSpec> = [];
		let fileSettings: ReadonlyArray<unknown> = [];

		if (filePath !== undefined) {
			const parsed = yield* readInputFile(filePath, ecosystems, {}).pipe(
				Effect.catchTag("UnrecognizedInputFileError", () =>
					Effect.flatMap(readersOf(filePath, ecosystems, help), (readers) =>
						Effect.fail(
							unrecognizedFileError(
								filePath,
								program,
								help,
								readers,
								tty,
								gated,
								config.ecosystem,
							),
						),
					),
				),
			);
			for (const warning of parsed.warnings) report(warning);
			fromFile = parsed.specs;
			fileSettings = parsed.settings === undefined ? [] : [parsed.settings];

			if (parsed.lockable === false) {
				yield* failWith(unlockableError(config, filePath, help, tty, ecosystems));
			}
			if (parsed.kind === InputFileKind.Lockfile) {
				lockfile = parsed.lockfile;
				lockfilePath = filePath;
			} else if (parsed.kind === InputFileKind.Manifest && parsed.lockable !== false) {
				detectionRan = true;
				// A manifest that names no specs is one whose ranges are not read,
				// which bundles only through its lockfile.
				const lockOnly = parsed.specs.length === 0;
				resolvesFresh = !lockOnly;
				const pinned = yield* pinFromLockfile(
					config,
					filePath,
					interactive,
					ecosystems,
					lockOnly,
					report,
				);
				if (pinned !== null) {
					lockfile = pinned.lockfile;
					lockfilePath = pinned.path;
					declared = parsed.required;
					// The lockfile supersedes the ranges: its roots are the same
					// dependencies, already pinned.
					fromFile = pinned.specs;
					if (pinned.settings !== undefined) {
						fileSettings = [...fileSettings, pinned.settings];
					}
				}
			}
		}

		const listed = yield* Effect.forEach(config.specFile, (specFile) =>
			readSpecFile(specFile, ecosystems),
		);
		const given = [...typed, ...listed.flat()];
		const collected = [...given, ...fromFile];

		yield* failWith(foreignSpecsError(collected, program));

		if (collected.length === 0) {
			return yield* Effect.fail(emptyInputError(config, program, help, gated));
		}

		const specs = dedupe(lockfile === undefined ? collected : given);
		return {
			specs,
			fromFile: specs.filter((spec) => fromFile.includes(spec)),
			typed,
			lockfile,
			lockfilePath,
			declared,
			resolvesFresh,
			detectionRan,
			fileSettings,
		};
	});

/** `--experimental id` where `gated` holds `id`, so a suggested command is not refused. */
const enabling = (id: string, gated: ReadonlyArray<string>): ReadonlyArray<string> =>
	gated.includes(id) ? ["--experimental", id] : [];

const emptyInputError = (
	config: Config,
	{ name, ecosystem }: Program,
	[{ id, help }]: CommandHelp,
	gated: ReadonlyArray<string>,
): InputError => {
	const flags = [
		...enabling(id, gated),
		...(ecosystem === undefined && Option.isSome(config.ecosystem) ? ["--ecosystem", id] : []),
	];
	const spec = portableCommand(name, [...flags, specArgument(help.package)]);
	const file = portableCommand(name, [...flags, "--file", help.manifest]);
	return new InputError(
		"Nothing to bundle.\n" +
			`  Pass one or more specs${spec ? `:  ${spec}` : ""}\n` +
			`  or point at a file${file ? `:      ${file}` : " with --file"}\n` +
			`  See \`${name} --help\` for everything else.`,
	);
};

/** The specs given as arguments, or a failure that names each one that is not a spec. */
const parseTyped = (
	raws: ReadonlyArray<string>,
	ecosystems: Ecosystems,
): Effect.Effect<ReadonlyArray<PackageSpec>, InputError> => {
	const { specs, errors } = parseSpecs(raws, ecosystems);
	if (errors.length === 0) return Effect.succeed(specs);

	return Effect.fail(
		new InputError(
			`${errors.length} invalid spec(s):\n` +
				errors.map((error) => `    ${redactSpecError(error).message}`).join("\n"),
		),
	);
};

/** The other ecosystems of the command that read `filePath`, which a refusal names. */
const readersOf = (
	filePath: string,
	ecosystems: Ecosystems,
	[, ...others]: CommandHelp,
): Effect.Effect<CommandHelp[number][], never, FileSystem.FileSystem | Path.Path> =>
	Effect.filter(others, ({ id }) => {
		const ecosystem = ecosystems.of(id);
		if (ecosystem === undefined) return Effect.succeed(false);
		const options: InputFileOptions = {};
		// Read only to name the way out: a refusal that still names the file
		// means the ecosystem knows it.
		return readInputFile(filePath, makeEcosystems(ecosystem), options).pipe(
			Effect.as(true),
			Effect.catchTag("UnrecognizedInputFileError", () => Effect.succeed(false)),
			Effect.orElseSucceed(() => true),
		);
	});

/**
 * Refuses a `--file` that is neither of the files the default ecosystem
 * reads. A list of specs is the likely one, so the message gives the command
 * that reads a list, and then each other ecosystem in `readers` that reads the
 * file, with the command that bundles it.
 */
const unrecognizedFileError = (
	filePath: string,
	program: Program,
	[{ id: ownId, help: own }]: CommandHelp,
	readers: ReadonlyArray<CommandHelp[number]>,
	tty: Tty.Service,
	gated: ReadonlyArray<string>,
	primary: Config["ecosystem"],
): InputError => {
	const flag = Option.exists(primary, (id) => id !== ownId) ? "--" + ownId + ":file" : "--file";
	const path = relativeToCwd(filePath, tty);
	if (!isPortableArgument(path)) {
		return new InputError(
			`${flag} reads ${inputFilesOf(own)}. This path needs shell-specific quoting.\n` +
				`  Read a list of specs by replacing ${flag} with --spec-file.` +
				readers
					.map(
						({ id, help }) =>
							`\n  For a ${help.name} file, use ${cliConfig.name} with ` +
							(gated.includes(id) ? `--experimental ${id}, ` : "") +
							`--ecosystem ${id} and the same --file path.`,
					)
					.join(""),
		);
	}
	const shown = quoteArgument(path);

	return new InputError(
		`${flag} reads ${inputFilesOf(own)}, and ${shown} is neither.\n` +
			`  Read a list of specs with --spec-file:  ${program.name} --spec-file ${shown}` +
			readers
				.map(
					({ id, help }) =>
						`\n  Bundle it as a ${help.name} file:  ` +
						[cliConfig.name, ...enabling(id, gated), "-e", id, "--file", shown].join(
							" ",
						) +
						(help.command === undefined ? "" : `, or ${help.command} --file ${shown}`),
				)
				.join(""),
	);
};

/**
 * Refuses a `--lockfile` that names a lockfile, or a manager's, for a file no
 * lockfile pins. `undefined` when `--lockfile` asks nothing of the file.
 */
const unlockableError = (
	config: Config,
	filePath: string,
	[{ help: own }]: CommandHelp,
	tty: Tty.Service,
	ecosystems: Ecosystems,
): InputError | undefined => {
	const policy = parseLockfilePolicy(config.lockfile, ecosystems.default);
	if (policy._tag === "Off" || policy._tag === "Detect") return undefined;
	const prefix = Option.exists(config.ecosystem, (id) => id !== ecosystems.default.id)
		? "--" + ecosystems.default.id + ":"
		: "--";
	const lock = isPortableArgument(config.lockfile)
		? `${prefix}lockfile ${quoteArgument(config.lockfile)}`
		: "The lockfile you named";
	return new InputError(
		`${lock} pins a ${own.manifest}, and no lockfile pins ` +
			`${relativeToCwd(filePath, tty)}.\n` +
			`  Pass the lockfile itself with ${prefix}file, or leave out ${prefix}lockfile.`,
	);
};

const failWith = (error: InputError | undefined): Effect.Effect<void, InputError> =>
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
): InputError | undefined => {
	if (program.ecosystem === undefined) return undefined;

	const foreign = specs.filter((spec) => spec.ecosystem !== undefined);
	if (foreign.length === 0) return undefined;

	const raws = foreign.map((spec) => spec.raw);
	const command = portableCommand(cliConfig.name, raws);
	const suggestion = command
		? `:  ${command}`
		: ". Pass the same specs using your shell's quoting.";
	return new InputError(
		`${program.name} bundles ${program.ecosystem} packages only, and ` +
			`${raws.length === 1 ? "this spec names" : "these specs name"} another ecosystem:\n` +
			raws.map((raw) => `    ${raw}`).join("\n") +
			`\n  Bundle from several ecosystems with ${cliConfig.name}${suggestion}`,
	);
};

export const dedupe = (specs: ReadonlyArray<PackageSpec>): ReadonlyArray<PackageSpec> => {
	const seen = new Set<string>();
	const out: Array<PackageSpec> = [];
	for (const spec of specs) {
		const features = [...new Set(spec.features)].toSorted();
		const key = `${spec.ecosystem ?? ""}|${spec.name}|${features.join(",")}|${JSON.stringify(spec.selector)}|${spec.condition ?? ""}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(spec);
	}
	return out;
};
