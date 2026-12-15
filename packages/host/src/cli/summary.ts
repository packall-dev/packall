import * as Option from "effect/Option";

import type {
	BundleContext,
	BundleResult,
	Ecosystems,
	PlatformFiles,
	RootResolution,
} from "@packall/core";
import {
	ecosystemOf,
	formatPackage,
	formatSize,
	formatSpec,
	indexPackages,
	Layout,
	nestsByEcosystem,
	outputEntries,
	packageFiles,
	packageKey,
} from "@packall/core";
import { cliConfig } from "./configs/cli.config.js";
import type { FlagDescriptor, FlagDescriptors, FlagType } from "./descriptors.js";
import { specDescriptor } from "./descriptors.js";
import { ForceMode } from "./enums/force-mode.js";
import {
	bytes as formatBytes,
	duration,
	pluralize,
	redactCredentials,
	redactText,
} from "./format.js";
import type { RunOutputs } from "./outputs.js";
import { ArtifactStatus, noOutputs, outcomeOf } from "./outputs.js";
import type { Tty } from "./tty.js";

/** How many warnings to print before collapsing the rest into a count. */
const MAX_WARNINGS_SHOWN = 8;

/** How many of the entries a dry run would write to print before collapsing the rest into a count. */
const MAX_ENTRIES_SHOWN = 20;

export type TextInput = {
	readonly result: BundleResult;
	readonly options: BundleContext;
	readonly tty: Tty.Service;
	readonly elapsedMs: number;
	readonly warnings: ReadonlyArray<string>;
	/** Lines that say what the run chose, printed above the warnings unless `quiet`. */
	readonly notes?: ReadonlyArray<string> | undefined;
	readonly quiet: boolean;
	/** Print resolved absolute paths instead of ones relative to the cwd. */
	readonly absolutePaths?: boolean | undefined;
	/** Supplies the command printed in a text dry-run summary. */
	readonly echo?: CommandEcho | undefined;
	readonly pinnedBy?: PinnedBy | undefined;
	readonly pins?: readonly PinnedBy[] | undefined;
	/** Specs resolved beside all of the run’s lockfiles. */
	readonly unpinnedSpecs?: number | undefined;
	/** What the run replaced and kept. Absent means it did neither. */
	readonly outputs?: RunOutputs | undefined;
};

export type PinnedBy = {
	readonly path: string;
	readonly format: string;
	readonly lockfileVersion: string;
	/** The workspace member the roots came from, when the lockfile covers several. */
	readonly importer?: string | undefined;
	/** How many specs the run resolved beside the lockfile, which pins none of them. */
	readonly unpinnedSpecs?: number | undefined;
};

type LockChoice = {
	/** Path of the lockfile that pinned the run, when one did. */
	readonly lockfile?: string | undefined;
	/** Echoes `--lockfile off` when a lockable manifest was resolved without a pin. */
	readonly skipLockfile?: boolean | undefined;
};
export type CommandEcho = LockChoice & {
	/** The name the command was typed under. Absent means `packall`. */
	readonly program?: string | undefined;
	/**
	 * A second command that reproduces the run, the ecosystem the run's
	 * unprefixed specs belong to, and the experimental features it needs.
	 * Set, the reproducing command is printed under this name too, always
	 * with `--ecosystem`.
	 */
	readonly companion?:
		| {
				readonly program: string;
				readonly ecosystem: string;
				readonly ecosystemFlags?: ReadonlyArray<string> | undefined;
				readonly experimental?: ReadonlyArray<string> | undefined;
		  }
		| undefined;
	/** A redacted argument cannot be reconstructed from its safe display text. */
	readonly repeatOriginal?: boolean | undefined;
	/** The experimental selectors to repeat, each echoed as `--experimental`. */
	readonly experimental?: ReadonlyArray<string> | undefined;
	/** `--ecosystem`, when the run named one other than the command's default. */
	readonly ecosystem?: string | undefined;
	/** The specs given as arguments. Those a file supplied are echoed as the file. */
	readonly specs: ReadonlyArray<string>;
	/** Every `--spec-file` the run read, each echoed as its path. */
	readonly specFiles?: ReadonlyArray<string> | undefined;
	/** Set when the run read `--file`, which is echoed as its path. */
	readonly file?: string | undefined;
	readonly prod?: boolean | undefined;
	/** Other registrations' files and the lock decisions made for each one. */
	readonly additionalFiles?:
		| readonly (LockChoice & { readonly id: string; readonly file: string })[]
		| undefined;
	readonly layout: Layout;
	readonly outDir: string;
	/** As `formatPlatformFilter` renders it — `"all"` when unrestricted. */
	readonly platforms: string;
	/** `--platform-threshold`, where the run gave it. A limit carries over; the default does not. */
	readonly platformThreshold?: number | undefined;
	/** The ecosystems' own flags as unquoted argv, as returned by `flagArguments`. */
	readonly ecosystemFlags?: ReadonlyArray<string> | undefined;
	readonly allVersions: boolean;
	readonly maxVersions?: number | undefined;
	readonly includePrerelease: boolean;
	readonly verify: boolean;
	/** Overwrite stance actually in force. */
	readonly force?: ForceMode | undefined;
	readonly forceSpecs?: ReadonlyArray<string> | undefined;
	/** Every `--registry`, as it was typed. */
	readonly registries?: ReadonlyArray<string> | undefined;
	readonly registryFallback?: boolean | undefined;
	readonly archiveName?: string | undefined;
};

/**
 * Renders an absolute path the way you would have typed it.
 *
 * `Flag.Directory` and `Flag.File` resolve their values before the handler sees
 * them, which is right for doing the work and wrong for showing it back: an
 * echoed command reading `--out ./temp` is what you meant, and it stays correct
 * when pasted somewhere else in the same tree.
 *
 * Paths outside the working directory keep their absolute form — a `../../..`
 * chain is longer than what it replaces and silently depends on where you run
 * it. Separators are normalised to `/`, which every shell on Windows accepts.
 *
 * The host arrives as a value rather than being read from `process`, so this is
 * testable without chdir'ing the test process — and so the identical function
 * renders virtual paths in a browser, where there is no `process` to read.
 */
export const relativeToCwd = (target: string, tty: Tty.Service): string => {
	const { path } = tty;
	if (!path.isAbsolute(target)) return target;

	const rel = path.relative(tty.cwd, target);
	if (rel === "") return ".";
	// `..` means outside the tree; an absolute `rel` means a different drive.
	if (rel.startsWith("..") || path.isAbsolute(rel)) return target;

	return `./${rel.split(path.sep).join("/")}`;
};

/**
 * `target` as the summary and stdout show it: relative to where the command
 * was run, as `relativeToCwd` writes it, or resolved when `absolute`.
 *
 * Relative is how the paths were typed, it is shorter, and it stays true if
 * the line is pasted into a script alongside the command.
 * `--print-absolute-path` opts out for logs read somewhere else entirely.
 */
export const shownPath = (target: string, tty: Tty.Service, absolute: boolean): string =>
	absolute ? tty.path.resolve(target) : relativeToCwd(target, tty);

// Single quotes are literal characters in cmd. Even inside double quotes,
// Bash and PowerShell expand $ and backticks, cmd expands % and can expand !,
// and PowerShell accepts typographic double quotes as delimiters.
export const isPortableArgument = (argument: string): boolean =>
	argument.length > 0 && !/^~|=~|["$`%!\\\u201c-\u201f\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(argument);

/**
 * Quotes one literal Bash word for the browser runner. The CLI only offers
 * complete commands that also work in PowerShell and cmd. Use
 * `equivalentCommand` for those suggestions.
 */
export const quoteArgument = (argument: string): string => {
	// Bash joins adjacent strings. Quote the apostrophe separately to keep
	// the rest literal even when it contains a dollar sign or backtick.
	if (/[$`"\\]/.test(argument)) return `'${argument.replaceAll("'", `'"'"'`)}'`;
	// A leading @ splats in PowerShell, cmd strips bare carets, and <, > and *
	// redirect or glob in the shell.
	if (/^--[a-z][\w-]*:[a-z][\w-]*$/.test(argument)) return argument;
	return /^[\w.@/~=-]+$/.test(argument) && !/^[@~]|=~/.test(argument)
		? argument
		: `"${argument}"`;
};

export const portableCommand = (program: string, args: readonly string[]): string => {
	if (!/^[\w.-]+$/.test(program) || !args.every(isPortableArgument)) return "";
	return [program, ...args.map(quoteArgument)].join(" ");
};

/**
 * A single spec as a command-line argument. Option-like names and subcommands
 * go through `--spec=`. Use `specArguments` for a list to retain request order.
 */
export const specArgument = (spec: string): string =>
	spec.startsWith("-") || spec === "plugin" || spec === "pack" || spec === "config"
		? `--${specDescriptor.name}=${spec}`
		: spec;

/** Keep requests in order when the parser collects positionals before repeated `--spec` flags. */
export const specArguments = (specs: readonly string[]): string[] =>
	specs.some((spec) => specArgument(spec) !== spec)
		? specs.map((spec) => `--${specDescriptor.name}=${spec}`)
		: [...specs];

const registryArguments = (echo: CommandEcho): ReadonlyArray<string> => [
	...(echo.registries ?? []).flatMap((registry) => ["--registry", redactCredentials(registry)]),
	...(echo.registryFallback === true ? ["--registry-fallback"] : []),
];

// Both the portable command and the plain-language fallback need the same
// lock decisions. Keep the original argv out of the fallback.
function lockChoices(echo: CommandEcho) {
	return [
		{ name: "--lockfile", choice: echo },
		...(echo.additionalFiles ?? []).map((choice) => ({
			name: "--" + choice.id + ":lockfile",
			choice,
		})),
	];
}

const inputArguments = (echo: CommandEcho, tty: Tty.Service): string[] => {
	// A file can carry fifty specs; echoing its path keeps the line readable
	// and keeps it tracking the file if that changes.
	const { specFiles = [], experimental = [] } = echo;
	const parts = [
		...experimental.flatMap((feature) => ["--experimental", feature]),
		...(echo.ecosystem === undefined ? [] : ["--ecosystem", echo.ecosystem]),
		...specArguments(echo.specs),
		...specFiles.flatMap((file) => ["--spec-file", relativeToCwd(file, tty)]),
	];
	if (echo.file !== undefined) parts.push("--file", relativeToCwd(echo.file, tty));
	if (echo.prod === true) parts.push("--prod");

	// Pinned as a path, never as `detect`: the point of this line is that it
	// reproduces the run somewhere else, where detection could find a different
	// file or none at all. `off` is echoed for the same reason — a run that
	// declined the lockfile has to keep declining it.
	for (const input of echo.additionalFiles ?? [])
		parts.push("--" + input.id + ":file", relativeToCwd(input.file, tty));
	for (const { name, choice } of lockChoices(echo)) {
		if (choice.lockfile !== undefined) parts.push(name, choice.lockfile);
		else if (choice.skipLockfile) parts.push(name, "off");
	}
	return parts;
};

/**
 * Returns the text dry-run command, or an empty string if an argument
 * cannot be quoted portably across Bash, PowerShell and cmd.
 * The command names a detected lockfile by path. Specs outside the lockfile
 * are resolved again, so ranges and tags can select different versions.
 */
export const equivalentCommand = (echo: CommandEcho, tty: Tty.Service): string => {
	if (echo.repeatOriginal) return "";
	// Redaction can hide shell syntax inside userinfo or a query.
	if (echo.registries !== undefined && !echo.registries.every(isPortableArgument)) return "";
	const parts = inputArguments(echo, tty);
	if (echo.layout !== Layout.PerSpec) parts.push("--layout", echo.layout);
	const out = relativeToCwd(echo.outDir, tty);
	if (out !== ".") parts.push("--out", out);
	parts.push(...selectionArguments(echo));
	if (!echo.verify) parts.push("--no-verify");
	if (echo.force === ForceMode.All) parts.push("--force");
	if (echo.force === ForceMode.None) parts.push("--no-force");
	if (echo.forceSpecs !== undefined && echo.forceSpecs.length > 0) {
		parts.push("--force-spec", echo.forceSpecs.join(","));
	}
	parts.push(...registryArguments(echo));
	if (echo.archiveName?.startsWith("-")) parts.push(`--archive-name=${echo.archiveName}`);
	else if (echo.archiveName !== undefined) parts.push("--archive-name", echo.archiveName);

	return portableCommand(echo.program ?? cliConfig.name, parts);
};

const selectionArguments = (echo: CommandEcho): ReadonlyArray<string> => [
	...(echo.platforms === "all" ? [] : ["--platform", echo.platforms]),
	...(echo.platformThreshold === undefined
		? []
		: ["--platform-threshold", String(echo.platformThreshold)]),
	...(echo.ecosystemFlags ?? []),
	...(echo.allVersions ? ["--all-versions"] : []),
	...(echo.maxVersions === undefined ? [] : ["--max-versions", String(echo.maxVersions)]),
	...(echo.includePrerelease ? ["--include-prerelease"] : []),
];

const PATH_TYPES: ReadonlySet<FlagType["_tag"]> = new Set(["File", "FileList", "Directory"]);

export function settingArguments(name: string, value: unknown, render: (item: string) => string) {
	const values = Array.isArray(value) ? value : [value];
	return values.flatMap((item) => {
		if (typeof item === "boolean") return [item ? "--" + name : "--no-" + name];
		const text = render(String(item));
		return text.startsWith("-") ? [`--${name}=${text}`] : ["--" + name, text];
	});
}

const argumentsFor = (
	descriptor: FlagDescriptor,
	parsed: unknown,
	tty: Tty.Service | undefined,
): ReadonlyArray<string> => {
	const value = Option.isOption(parsed) ? Option.getOrUndefined(parsed) : parsed;
	const fallback = "default" in descriptor.type ? descriptor.type.default : undefined;
	if (value === undefined || value === fallback) return [];
	return settingArguments(descriptor.name, value, (item) =>
		tty !== undefined && PATH_TYPES.has(descriptor.type._tag) ? relativeToCwd(item, tty) : item,
	);
};

/**
 * Unquoted argv for the parsed flags of `descriptors`. Pass the result to
 * `equivalentCommand` as `ecosystemFlags` so it can check the entire command.
 * A flag left at its default is not written. Given `tty`, a path is written
 * relative to its working directory, as `relativeToCwd` renders it.
 */
export const flagArguments = (
	descriptors: FlagDescriptors,
	values: Readonly<Record<string, unknown>>,
	tty?: Tty.Service,
): ReadonlyArray<string> =>
	Object.entries(descriptors).flatMap(([key, descriptor]) =>
		argumentsFor(descriptor, values[key], tty),
	);

/**
 * How to repeat the run. The companion's line always names the ecosystem: its
 * default may differ from the one this run used, and the typed command may
 * have had no flag to say so.
 */
const rerunLines = (echo: CommandEcho | undefined, tty: Tty.Service): ReadonlyArray<string> => {
	if (echo === undefined) return ["  Re-run without --dry-run to fetch them."];
	const commands = [equivalentCommand(echo, tty)];
	if (echo.companion !== undefined)
		commands.push(equivalentCommand({ ...echo, ...echo.companion }, tty));
	if (!commands.includes("")) {
		return [
			"  Re-run without --dry-run to fetch them:",
			"",
			...commands.map((line) => `    ${line}`),
		];
	}
	const lines = [
		echo.repeatOriginal
			? "  The experimental selectors cannot be repeated safely."
			: "  An argument needs shell-specific quoting.",
		"  Re-run your original command without --dry-run, keeping the same options.",
	];
	for (const { name, choice } of lockChoices(echo)) {
		if (choice.lockfile !== undefined) lines.push(`  Pass the reported lockfile with ${name}.`);
		else if (choice.skipLockfile)
			lines.push(`  Use ${name} off to keep resolving ranges without a lockfile.`);
	}
	return lines;
};

/**
 * A line for each root its ecosystem left environments out for, naming them
 * with the first reason given, and ending with that ecosystem's
 * `keepEnvironment`, from `keepBy`, where it has one.
 */
export const leftOutNotes = (
	roots: ReadonlyArray<RootResolution>,
	ecosystems: Ecosystems,
	keepBy: ReadonlyMap<string, string>,
): ReadonlyArray<string> =>
	roots.flatMap((root) => {
		const [first] = root.leftOut ?? [];
		if (first === undefined || root.leftOut === undefined) return [];
		const where = root.leftOut.map((each) => each.environment).join(", ");
		const keep = keepBy.get(root.ecosystem);
		return (
			`${formatSpec(root.spec, ecosystems)} is not bundled for ${where} (${first.reason})` +
			(keep === undefined ? "." : `; ${keep}.`)
		);
	});

export type PlatformWarningInput = {
	readonly dryRun: boolean;
	/** Whether `--platform` named the platforms, which answers the question the warning asks. */
	readonly platformGiven: boolean;
	readonly askedAboutSize: boolean;
	/** Further ways to narrow the bundle, each a clause naming a flag: `name fewer interpreters with --python`. */
	readonly narrowings: ReadonlyArray<string>;
};

/** Why some sizes are only upper bounds, and how many files have none, as sentences. */
const sizeCaveats = (files: PlatformFiles): string => {
	const bounded =
		files.bounded.length === 0
			? ""
			: ` ${files.bounded.join(" and ")} sizes are upper bounds: the registry did not let this run read how large some files are.`;
	const unknown =
		files.unknown === 0
			? ""
			: ` ${pluralize(files.unknown, "file")} had no size and counted as nothing.`;
	return bounded + unknown;
};

/**
 * The size threshold's warning, or nothing where it has none to give.
 *
 * Without a threshold, the bundle exceeded the default and nobody was asked
 * or had named the platforms. With one, the bundle exceeded it only on the
 * strength of upper bounds, which a limit is not applied to.
 */
export const platformWarning = (
	files: PlatformFiles | undefined,
	input: PlatformWarningInput,
): string | undefined => {
	if (files === undefined || !files.exceeded) return undefined;
	const holds = input.dryRun ? "would hold" : "holds";
	const amount = formatSize(files.bytes, files);
	if (files.thresholdGiven) {
		return (
			`the bundle ${holds} ${amount} of platform-specific files, over the ${files.threshold} MB ` +
			`that --platform-threshold allows, and ${formatBytes(files.exactBytes)} of it is known; ` +
			`the limit is not applied to upper bounds.${sizeCaveats(files)}`
		);
	}
	if (input.askedAboutSize || input.platformGiven) return undefined;
	const remedies = ["Keep only the platforms you need with --platform", ...input.narrowings];
	return (
		`the bundle ${holds} ${amount} of platform-specific files for ${pluralize(files.platforms.length, "platform")}, ` +
		`over the ${files.threshold} MB --platform-threshold default. ${remedies.join(", ")}, ` +
		`or pass --platform-threshold 0 to keep every platform without this warning.${sizeCaveats(files)}`
	);
};

/** `input.notes` as the summary prints them, after a blank line, or nothing under `quiet`. */
const noteLines = (input: TextInput): ReadonlyArray<string> =>
	input.quiet || input.notes === undefined || input.notes.length === 0
		? []
		: ["", ...input.notes.map((note) => `  ${note}`)];

/**
 * What a dry run would write at the top of `--out`, after a blank line, for
 * a run with more than one ecosystem: its shape is one a single-ecosystem run
 * never has, so it is shown before anything is written. Nothing otherwise.
 */
const plannedEntryLines = (
	result: BundleResult,
	options: BundleContext,
	show: (target: string) => string,
): ReadonlyArray<string> => {
	if (!nestsByEcosystem(result.resolution.packages)) return [];
	const entries = outputEntries(result.resolution, options);
	const more = entries.length - MAX_ENTRIES_SHOWN;
	return [
		"",
		`  Would write in ${show(options.outDir)}:`,
		...entries.slice(0, MAX_ENTRIES_SHOWN).map((entry) => `    ${entry}`),
		...(more > 0 ? [`    … and ${more} more`] : []),
	];
};

/**
 * One line for each artifact a run wrote, up to 20, with its size, how many
 * packages it holds, and whether it replaced an existing file.
 */
const artifactLines = (
	result: BundleResult,
	outputs: RunOutputs,
	show: (target: string) => string,
): ReadonlyArray<string> => {
	const lines = result.artifacts.slice(0, 20).map((artifact) => {
		// The manifest and the import guide hold no packages, and "(0
		// packages)" beside them reads as a fault rather than as a fact.
		const notes = [
			...(artifact.packageCount === 0 ? [] : [pluralize(artifact.packageCount, "package")]),
			...(outputs.replaced.has(artifact.path) ? ["replaced"] : []),
		];
		const count = notes.length === 0 ? "" : `  (${notes.join(", ")})`;
		return `  ${show(artifact.path)}  ${formatBytes(artifact.bytes)}${count}`;
	});
	return result.artifacts.length > 20
		? [...lines, `  … and ${result.artifacts.length - 20} more`]
		: lines;
};

/**
 * What a run left in `--out`: how many artifacts it wrote and replaced, and
 * the existing files it kept, or that it kept every one and wrote nothing.
 */
const receiptLines = (
	result: BundleResult,
	input: TextInput,
	show: (target: string) => string,
): ReadonlyArray<string> => {
	const { replaced, kept } = input.outputs ?? noOutputs;
	const out = show(input.options.outDir);
	const keptFiles = [
		...kept.slice(0, MAX_ENTRIES_SHOWN).map((file) => `    ${show(file)}`),
		...(kept.length > MAX_ENTRIES_SHOWN
			? [`    … and ${kept.length - MAX_ENTRIES_SHOWN} more`]
			: []),
	];
	if (result.artifacts.length === 0) {
		if (kept.length === 0) return [`  Nothing written in ${out}`];
		return [
			`  Nothing written: kept ${pluralize(kept.length, "existing file")} in ${out}`,
			...keptFiles,
		];
	}
	const totalOut = result.artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0);
	return [
		`  ${pluralize(result.artifacts.length, "artifact")} in ${out} ` +
			`(${formatBytes(totalOut)} total)` +
			(replaced.size === 0 ? "" : `, ${replaced.size} replaced`),
		...(kept.length === 0
			? []
			: [`  kept ${pluralize(kept.length, "existing file")}, not rebuilt:`, ...keptFiles]),
	];
};

export const toText = (input: TextInput): string => {
	const lines: Array<string> = [];
	const { result } = input;

	const show = (target: string): string =>
		shownPath(target, input.tty, input.absolutePaths === true);

	// Stated before anything else, because "which versions did I actually get"
	// is the question a pinned run exists to answer, and the answer is different
	// from an unpinned one.
	const pins = input.pins ?? (input.pinnedBy ? [input.pinnedBy] : []);
	for (const pin of pins) {
		// The importer is named whenever there is one, because a lockfile found by
		// walking up covers the whole repository and "which part of it" is then a
		// real question about what is in the bundle.
		const importer = pin.importer === undefined ? "" : `, workspace ${pin.importer}`;
		lines.push("");
		lines.push(
			`  pinned by ${show(pin.path)} ` +
				`(${pin.format}, lockfileVersion ${pin.lockfileVersion}${importer})`,
		);
	}
	const fresh = input.unpinnedSpecs ?? pins[0]?.unpinnedSpecs ?? 0;
	if (pins.length && fresh > 0) {
		lines.push(
			`  ${pluralize(fresh, "spec")} resolved fresh, outside the ${pins.length === 1 ? "lockfile" : "lockfiles"}`,
		);
	}
	lines.push(...noteLines(input));

	const uniqueWarnings = [...new Set(input.warnings.map(redactText))];
	if (uniqueWarnings.length > 0) {
		lines.push("");
		for (const warning of uniqueWarnings.slice(0, MAX_WARNINGS_SHOWN)) {
			lines.push(`  warning: ${warning}`);
		}
		if (uniqueWarnings.length > MAX_WARNINGS_SHOWN) {
			lines.push(`  … and ${uniqueWarnings.length - MAX_WARNINGS_SHOWN} more warning(s)`);
		}
	}

	if (result.dryRun) {
		lines.push("");
		lines.push(
			`Dry run — nothing downloaded. ${pluralize(result.resolution.packages.length, "package")} would be bundled:`,
		);
		for (const root of result.resolution.roots) {
			const versions =
				root.versions.length === 1 ? root.versions[0] : `${root.versions.length} versions`;
			const count = root.closure.length;
			const ecosystem = ecosystemOf(root.ecosystem, input.options.ecosystems);
			// The same rule as a printed package: a root says its ecosystem
			// exactly when that is not the run's default.
			const name =
				ecosystem === input.options.ecosystems.default
					? root.spec.name
					: `${ecosystem.id}:${root.spec.name}`;
			lines.push(`  ${name} → ${versions}  (${pluralize(count, "package")} in closure)`);
		}
		lines.push(...plannedEntryLines(result, input.options, show));
		lines.push("", ...rerunLines(input.echo, input.tty), "");
		return `${lines.join("\n")}\n`;
	}

	lines.push("");
	lines.push(
		`Done in ${duration(input.elapsedMs)} — ` +
			`${pluralize(result.resolution.packages.length, "package")}, ` +
			`${formatBytes(result.downloadedBytes)} downloaded.`,
	);

	if (result.unverified.length > 0) {
		lines.push(
			`  ${pluralize(result.unverified.length, "package")} had at least one file without a supported checksum.`,
		);
	}

	lines.push("");
	if (!input.quiet) lines.push(...artifactLines(result, input.outputs ?? noOutputs, show), "");
	lines.push(...receiptLines(result, input, show), "");

	return `${lines.join("\n")}\n`;
};

/**
 * The run's unverified packages, as it prints them. A package with several
 * files shows how many lacked a supported checksum, e.g. `demo@1.0.0 (1/3)`.
 */
const printedUnverified = (result: BundleResult, options: BundleContext): ReadonlyArray<string> => {
	const index = indexPackages(result.resolution);
	return result.unverified.flatMap((key) => {
		const pkg = index.get(key);
		if (pkg === undefined) return [];

		const printed = formatPackage(pkg, options.ecosystems);
		const total = pkg.manifest.dists.length;
		return total === 1
			? printed
			: `${printed} (${result.unverifiedFiles.get(key) ?? total}/${total})`;
	});
};

/**
 * The size threshold's measurement, as `--json` reports it once the
 * platform-specific files exceed the threshold, and nothing before.
 */
const platformFilesJson = (files: PlatformFiles | undefined) =>
	files === undefined || !files.exceeded
		? {}
		: {
				platformFiles: {
					bytes: files.bytes,
					exact: files.exact,
					complete: files.complete,
					exactBytes: files.exactBytes,
					bounded: files.bounded,
					unknown: files.unknown,
					files: files.files,
					threshold: {
						mb: files.threshold,
						source: files.thresholdGiven ? "explicit" : "default",
					},
					platforms: files.platforms,
				},
			};

const onlyItem = <T>(items: readonly T[]) => (items.length === 1 ? items[0] : undefined);

/**
 * The machine-readable summary. `warnings` are the run's own, printed after
 * the resolution's. `outputs` says what the run replaced, kept and skipped.
 * `experimental` lists the features `--experimental` enabled.
 */
export const toJson = (
	result: BundleResult,
	options: BundleContext,
	elapsedMs: number,
	warnings: ReadonlyArray<string> = [],
	outputs: RunOutputs = noOutputs,
	experimental: ReadonlyArray<string> = [],
): string => {
	const filesByKey = packageFiles(result.resolution, options, result.sizes);
	return JSON.stringify(
		{
			ok: true,
			dryRun: result.dryRun,
			elapsedMs,
			outDir: options.outDir,
			layout: options.layout,
			totals: {
				packages: result.resolution.packages.length,
				downloadedBytes: result.downloadedBytes,
				artifacts: result.artifacts.length,
				artifactBytes: result.artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0),
			},
			roots: result.resolution.roots.map((root) => ({
				ecosystem: root.ecosystem,
				name: root.spec.name,
				raw: root.spec.raw,
				versions: root.versions,
				closureSize: root.closure.length,
			})),
			artifacts: result.artifacts.map((artifact) => ({
				...artifact,
				status: outputs.replaced.has(artifact.path)
					? ArtifactStatus.Replaced
					: ArtifactStatus.Created,
			})),
			packages: result.resolution.packages.map((pkg) => {
				const files =
					filesByKey.get(packageKey(pkg.ecosystem, pkg.name, pkg.version)) ?? [];
				// The legacy fields are both null when a package has several files.
				const integrity = onlyItem(files)?.["integrity"];
				return {
					ecosystem: pkg.ecosystem,
					name: pkg.name,
					version: pkg.version,
					integrity: typeof integrity === "string" ? integrity : null,
					// The legacy tarball keeps the registry URL. files[].url is redacted.
					tarball: onlyItem(pkg.manifest.dists)?.tarball ?? null,
					files,
				};
			}),
			unverified: printedUnverified(result, options),
			warnings: [
				...new Set(
					[
						...result.resolution.warnings.map((warning) => warning.message),
						...warnings,
					].map(redactText),
				),
			],
			...platformFilesJson(result.resolution.platformFiles),
			outcome: outcomeOf(result),
			kept: outputs.kept,
			skippedSpecs: outputs.skippedSpecs,
			experimental,
		},
		null,
		2,
	);
};

/**
 * Preserves the backend's advice and prefixes the message with the human-readable
 * error tag unless it already starts with that label.
 */
export const formatError = (error: unknown): string => {
	if (error instanceof Error) {
		const prefix = taggedPrefix(error);
		// Some messages already open by naming themselves — `OutputError` reads
		// "Output error at /path: …" — and prefixing those produced a stutter:
		// "Output: Output error at …". Where the message already leads with the
		// prefix, it is doing the prefix's job.
		return startsWithPrefix(error.message, prefix)
			? error.message
			: `${prefix}: ${error.message}`;
	}
	return `Error: ${String(error)}`;
};

/**
 * The error's own `_tag`, humanised — or a plain `Error` when it carries none.
 *
 * Read off the value rather than cast onto it, so an ordinary `Error` and one
 * of ours are told apart by what is actually there.
 */
const taggedPrefix = (error: Error): string => {
	const tag = errorTag(error);
	return tag === undefined ? "Error" : humanizeTag(tag);
};

export const errorTag = (error: unknown): string | undefined => {
	if (typeof error !== "object" || error === null || !("_tag" in error)) return undefined;
	return typeof error._tag === "string" ? error._tag : undefined;
};

const startsWithPrefix = (message: string, prefix: string): boolean =>
	message.toLowerCase().startsWith(prefix.toLowerCase());

/** `RegistryUnreachableError` -> `Registry unreachable`. */
const humanizeTag = (tag: string): string => {
	const withoutSuffix = tag.replace(/Error$/, "");
	const spaced = withoutSuffix.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
	return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
};
