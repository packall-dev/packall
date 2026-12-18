/**
 * Flag design follows one rule: **the unflagged command should produce a bundle
 * that actually installs offline on a machine that is not this one.**
 *
 * Every switch in this file either makes the bundle smaller or makes the run
 * faster, and both are things a user should opt into knowingly. The rule cannot
 * sit on any single descriptor, because it is what decides each default
 * relative to all the others.
 */
import { DEFAULT_PLATFORM_THRESHOLD, Layouts } from "@packall/core";
import { Setting } from "@packall/plugin";
import { MAX_TIMEOUT_MS } from "../limits.js";
import type { CommandHelp } from "./help.js";
import {
	fileDescription,
	forceSpecHelp,
	lockfileDescription,
	platformDescription,
	prodDescription,
	registryHelp,
	specsDescription,
	specRouting,
} from "./help.js";

/**
 * Above this many archives, per-spec means importing a lot of separate
 * tarballs, which is worth a second thought before writing them.
 */
export const DEFAULT_LAYOUT_PROMPT_THRESHOLD = 20;

/**
 * What a flag accepts, and what it is when absent.
 *
 * A `default` of `undefined` means the flag is genuinely optional — absent is
 * distinguishable from any value it could carry. That distinction is not
 * decoration: `--force` relies on it to tell "replace everything" from "refuse"
 * from "ask me per file".
 */
export type FlagType =
	| { readonly _tag: "Boolean"; readonly default: boolean | undefined }
	| { readonly _tag: "Integer"; readonly default: number | undefined }
	| { readonly _tag: "Text"; readonly default: string | undefined }
	/** Repeatable, and absent means an empty list rather than nothing. */
	| { readonly _tag: "TextList" }
	| { readonly _tag: "IntegerList" }
	| { readonly _tag: "BooleanList" }
	| { readonly _tag: "Choice"; readonly choices: ReadonlyArray<string> }
	| { readonly _tag: "File"; readonly mustExist: boolean }
	/** Repeatable, and absent means an empty list rather than nothing. */
	| { readonly _tag: "FileList"; readonly mustExist: boolean }
	| { readonly _tag: "Directory"; readonly default: string };

/** When a flag only means something in the presence of another. */
export type FlagDependency = {
	readonly flag: string;
	/** Required value of the controlling flag; presence alone when absent. */
	readonly value?: string | boolean | undefined;
};

export type FlagDescriptor = {
	readonly name: string;
	/** A second name. One letter is typed with one dash, a word with two. */
	readonly alias?: string | undefined;
	/** Placeholder shown in help, e.g. `PATH` in `--file PATH`. */
	readonly metavar?: string | undefined;
	readonly description: string;
	/** A plugin's flag can name a group of its own, which is checked by `Setting.validateGroup`. */
	readonly group: Setting.GroupName;
	readonly type: FlagType;
	readonly dependsOn?: FlagDependency | undefined;
	/** The id of the ecosystem that owns the flag. Absent on a flag every ecosystem reads. */
	readonly ecosystem?: string | undefined;
	/** Where an ecosystem prefix goes, and how the command reads an unprefixed value. */
	readonly routing?: { readonly label: string; readonly help: string } | undefined;
};

/** Flags by the key their parsed value is read under. */
export type FlagDescriptors = Readonly<Record<string, FlagDescriptor>>;

/** An alias as it is typed: `-f` for a letter, `--specs-file` for a word. */
export const formatAlias = (alias: string): string =>
	alias.length === 1 ? `-${alias}` : `--${alias}`;

export const specsDescriptor = { name: "spec", metavar: "SPEC" } as const;

/** The positional specs of a command, with the examples `help` gives for them. */
export const specsDescriptorFor = (help: CommandHelp) =>
	({ ...specsDescriptor, description: specsDescription(help) }) as const;

// The same as a positional spec, under a name: for scripts, and, written
// `--spec=-name`, for a name that begins with `-`.
export const specDescriptor = {
	name: "spec",
	alias: "s",
	metavar: "SPEC",
	description: "A package to bundle, exactly as a positional spec is. Repeatable",
	group: Setting.Group.Input,
	type: { _tag: "TextList" },
} as const satisfies FlagDescriptor;

/** The flags every ecosystem reads that are listed ahead of `--file`. */
const specDescriptorsFor = (help: CommandHelp) =>
	({
		spec: { ...specDescriptor, routing: specRouting(help) },
		// A list of specs is this tool's own format, so it has a flag of its own
		// and `--file` is left to the files an ecosystem defines.
		specFile: {
			name: "spec-file",
			alias: "specs-file",
			metavar: "PATH",
			description:
				"Read one spec per line with # and // comments. Prefix specs only, never the file path. Repeatable",
			routing: { ...specRouting(help), label: "Ecosystem prefix per line" },
			group: Setting.Group.Input,
			type: { _tag: "FileList", mustExist: true },
		},
	}) as const satisfies FlagDescriptors;

/** `--file` and the flags that depend on it, which say what `help` gives them to say. */
const fileDescriptorsFor = (help: CommandHelp) =>
	({
		file: {
			name: "file",
			alias: "f",
			metavar: "PATH",
			description: fileDescription(help),
			group: Setting.Group.Input,
			type: { _tag: "File", mustExist: true },
		},
		prod: {
			name: "prod",
			description: prodDescription(help),
			group: Setting.Group.Selection,
			type: { _tag: "Boolean", default: false },
			dependsOn: { flag: "file" },
		},
		// Defaults to detecting, because a range resolved fresh is only accidentally
		// the version that was installed, and a lockfile sitting next to the
		// package.json is an unambiguous statement of which one that was. Nothing is
		// silent about it: the run says which file pinned it, and `--lockfile off`
		// is one flag away.
		lockfile: {
			name: "lockfile",
			metavar: "MODE",
			description: lockfileDescription(help),
			group: Setting.Group.Input,
			type: { _tag: "Text", default: "detect" },
		},
	}) as const satisfies FlagDescriptors;

/** The flags every ecosystem reads that are listed after `--lockfile`. */
const runDescriptorsFor = (help: CommandHelp) =>
	({
		// `Flag.Directory` resolves a value that was actually typed to an absolute
		// path before the handler sees it. The *default* is not resolved — a default
		// short-circuits the primitive — so `.` arrives as `.`, and both routes end
		// up echoing the way you typed them.
		out: {
			name: "out",
			alias: "o",
			metavar: "DIR",
			description: "Directory to write bundles into (default: the current directory)",
			group: Setting.Group.Output,
			type: { _tag: "Directory", default: "." },
		},
		layout: {
			name: "layout",
			description:
				"per-spec: separate archives (default) · single: one deduplicated archive · " +
				"dir: unpacked tree · flat: one directory of files per ecosystem",
			group: Setting.Group.Output,
			type: { _tag: "Choice", choices: Layouts },
		},
		// Optional rather than defaulted, because absence and the number 20 mean
		// different things. Left alone, the run *asks* at 20. Given a number, the
		// question has already been answered — switch at that many archives and say
		// so, which is what somebody scripting this wants. `0` declines both.
		layoutThreshold: {
			name: "layout-threshold",
			metavar: "N",
			description:
				`Switch to --layout single above N archives (N must be nonnegative), or at 2x duplication, without asking. ` +
				`Omit to be asked instead at ${DEFAULT_LAYOUT_PROMPT_THRESHOLD}; pass 0 to neither ask nor switch`,
			group: Setting.Group.Output,
			type: { _tag: "Integer", default: undefined },
		},
		archiveName: {
			name: "archive-name",
			metavar: "NAME",
			description: "Base name for the archive in --layout single",
			group: Setting.Group.Output,
			type: { _tag: "Text", default: undefined },
			dependsOn: { flag: "layout", value: "single" },
		},
		allVersions: {
			name: "all-versions",
			description: "Bundle every published version matching a range, not just the best match",
			group: Setting.Group.Selection,
			type: { _tag: "Boolean", default: false },
		},
		maxVersions: {
			name: "max-versions",
			metavar: "N",
			description:
				"With --all-versions, keep at most the N newest matching versions (at least 1)",
			group: Setting.Group.Selection,
			type: { _tag: "Integer", default: undefined },
			dependsOn: { flag: "all-versions", value: true },
		},
		includePrerelease: {
			name: "include-prerelease",
			description: "Let prereleases satisfy ranges",
			group: Setting.Group.Selection,
			type: { _tag: "Boolean", default: false },
		},
		// Repeatable, and each occurrence may itself list several targets. PowerShell
		// parses an unquoted `a,b` as an array literal and joins it with a space when
		// handing it to a native command, so `--platform win32,linux` arrives as the
		// single argument "win32 linux" — hence separators are commas *or* whitespace,
		// and `--platform win32 --platform linux` works too.
		platform: {
			name: "platform",
			metavar: "LIST",
			description: platformDescription(help),
			group: Setting.Group.Selection,
			type: { _tag: "TextList" },
		},
		// Mirrors `--layout-threshold`: omitted, the run asks, or warns where it
		// cannot ask; given, the number is a limit, and `--yes` answers questions,
		// not limits.
		platformThreshold: {
			name: "platform-threshold",
			metavar: "MB",
			description:
				`Refuse a bundle whose platform-specific files are known to exceed MB megabytes (MB must be nonnegative), naming the platforms that fit; upper bounds alone only warn. ` +
				`Omit to be asked which platforms to keep above ${DEFAULT_PLATFORM_THRESHOLD} MB, or warned where nothing can be asked; pass 0 for no limit and no warning`,
			group: Setting.Group.Selection,
			type: { _tag: "Integer", default: undefined },
		},
		// One list for every ecosystem, split by the prefix a spec takes. What
		// follows the prefix is the ecosystem's own to read.
		registry: {
			name: "registry",
			alias: "r",
			metavar: "REGISTRY",
			...registryHelp(help),
			group: Setting.Group.Registry,
			type: { _tag: "TextList" },
		},
		// Off by default because a name missing from a private registry would be
		// asked of the next one, which may be public.
		registryFallback: {
			name: "registry-fallback",
			description:
				"Ask a package's next registry when one does not know the package. Off by default, so only the first is asked",
			group: Setting.Group.Registry,
			type: { _tag: "Boolean", default: false },
		},
		// The one deadline in the tool: connect, preflight and each request are all
		// bounded by it. It bounds how long the registry may stay *silent*, not how
		// long a download may take — the response body is read outside the ceiling —
		// so ten seconds is long enough for a slow registry and short enough that a
		// dead one is reported while somebody is still watching.
		timeout: {
			name: "timeout",
			metavar: "MS",
			description: `Allow 1 to ${MAX_TIMEOUT_MS} milliseconds for each connection, preflight check and request to respond`,
			group: Setting.Group.Registry,
			type: { _tag: "Integer", default: 10_000 },
		},
		retries: {
			name: "retries",
			metavar: "N",
			description:
				"Retries for transient failures (5xx, 429, dropped connections). Use 0 or more",
			group: Setting.Group.Registry,
			type: { _tag: "Integer", default: 3 },
		},
		concurrency: {
			name: "concurrency",
			alias: "c",
			metavar: "N",
			description: "Simultaneous registry requests (at least 1)",
			group: Setting.Group.Registry,
			type: { _tag: "Integer", default: 10 },
		},
		dryRun: {
			name: "dry-run",
			description: "Resolve and report without prompting or writing a bundle",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: false },
		},
		verify: {
			name: "verify",
			description: "Check downloaded files against supported checksums from their registries",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: true },
		},
		// Two flags rather than one overloaded flag. A Flag.orElse union of
		// boolean | specs under a single name cannot work in Effect v4: Flag.Boolean
		// never fails, so absent parses as false and is indistinguishable from
		// --no-force; and with the string branch first, a value-less --force is a
		// hard parse error orElse will not recover. Splitting the names avoids both,
		// and costs nothing -- the policies were never really one value.
		//
		// The absent default is what makes absent distinguishable from --no-force,
		// which is what keeps the default at prompt rather than silently refusing.
		force: {
			name: "force",
			description:
				"Replace any existing output file. --no-force refuses. Omit to ask per file when possible",
			group: Setting.Group.Output,
			type: { _tag: "Boolean", default: undefined },
		},
		// Composes with --force rather than overriding it: these are always
		// replaced, and --force governs everything else. So --no-force --force-spec
		// tsdown means "refuse, except tsdown".
		//
		// No value here is reserved, so a package really called prompt, true or
		// false can be named -- all three exist on npm.
		forceSpec: {
			name: "force-spec",
			metavar: "SPEC",
			...forceSpecHelp(help),
			group: Setting.Group.Output,
			type: { _tag: "TextList" },
		},
		printAbsolutePath: {
			name: "print-absolute-path",
			description: "Report full paths instead of ones relative to the current directory",
			group: Setting.Group.Output,
			type: { _tag: "Boolean", default: false },
		},
		json: {
			name: "json",
			description: "Emit a machine-readable summary on stdout",
			group: Setting.Group.Output,
			type: { _tag: "Boolean", default: false },
		},
		quiet: {
			name: "quiet",
			alias: "q",
			description:
				"Hide progress and the final artifact list. Keep the summary, warnings, errors and results.",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: false },
		},
		interactive: {
			name: "interactive",
			alias: "i",
			description: "Ask which lockfile and platforms to use when questions are available",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: false },
		},
		nonInteractive: {
			name: "non-interactive",
			description:
				"Never prompt. Existing files still need --force or --force-spec to replace them",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: false },
		},
		accessible: {
			name: "accessible",
			description:
				"Show plain progress lines and numbered choices without redrawing the screen",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: false },
		},
		color: {
			name: "color",
			description:
				"Use terminal colors where supported. --no-color removes styling and keeps animation",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: true },
		},
		yes: {
			name: "yes",
			alias: "y",
			description:
				"Take defaults without prompting, like --non-interactive. Grants no overwrite permission",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: false },
		},
	}) as const satisfies FlagDescriptors;

/**
 * The flags every ecosystem reads, whichever ecosystems a command has. What
 * `--file`, `--prod` and `--lockfile` say they read, and the platform tags
 * `--platform` takes, come from `help`.
 */
export const sharedDescriptorsFor = (help: CommandHelp) => ({
	...specDescriptorsFor(help),
	...fileDescriptorsFor(help),
	...runDescriptorsFor(help),
});

export type SharedDescriptors = ReturnType<typeof sharedDescriptorsFor>;

/**
 * `--ecosystem` for a command that bundles from `ids`, where a spec that
 * names no ecosystem belongs to the first ecosystem of `help`.
 */
export const ecosystemDescriptor = <const Ids extends ReadonlyArray<string>>(
	ids: Ids,
	[fallback]: CommandHelp,
) =>
	({
		name: "ecosystem",
		alias: "e",
		metavar: "ID",
		description:
			"Choose the ecosystem for --file and for specs and registries without a prefix. " +
			ids.map((id) => (id === fallback.id ? `${id} (default)` : id)).join(", "),
		group: Setting.Group.Input,
		type: { _tag: "Choice", choices: ids },
	}) as const satisfies FlagDescriptor;

export const configDescriptors = {
	config: {
		name: "config",
		metavar: "PATH",
		description: "Read only this configuration file",
		group: Setting.Group.Input,
		type: { _tag: "Text", default: undefined },
	},
	noConfig: {
		name: "no-config",
		description: "Skip user and project configuration",
		group: Setting.Group.Input,
		type: { _tag: "Boolean", default: false },
	},
	printConfig: {
		name: "print-config",
		description: "Print resolved settings with defaults, overrides and sources, then exit",
		group: Setting.Group.Input,
		type: { _tag: "Boolean", default: false },
	},
	saveConfig: {
		name: "save-config",
		metavar: "PATH",
		description: "Save project settings and explicit overrides after a successful bundle",
		group: Setting.Group.Output,
		type: { _tag: "Text", default: undefined },
	},
} as const satisfies FlagDescriptors;

export const policyDescriptor = {
	name: "experimental-policy",
	metavar: "POLICY",
	description: "Warn once per unapproved feature (default), or deny its use",
	group: Setting.Group.Other,
	type: { _tag: "Choice", choices: ["warn", "deny"] },
} as const satisfies FlagDescriptor;

/**
 * `--experimental` and `--experimental-strict` for a command whose
 * experimental features are `features`. The command keeps both flags when
 * `features` is empty.
 */
export const experimentalDescriptorsFor = (features: ReadonlyArray<string>) =>
	({
		experimental: {
			name: "experimental",
			metavar: "FEATURE",
			description:
				features[0] === undefined
					? 'Approve a feature or "*". Repeatable. Nothing is experimental in this version. Any other name warns'
					: `Approve a feature, "*" or "${features[0].split(":")[0]}:*". Repeatable. Experimental in this version: ${features.join(", ")}. Any other name warns`,
			group: Setting.Group.Other,
			type: { _tag: "TextList" },
		},
		experimentalStrict: {
			name: "experimental-strict",
			description:
				"Fail when --experimental names a feature that is not experimental in this version",
			group: Setting.Group.Other,
			type: { _tag: "Boolean", default: false },
		},
	}) as const satisfies FlagDescriptors;

export type ExperimentalDescriptors = ReturnType<typeof experimentalDescriptorsFor>;

/** The key a command's positional specs are parsed under. */
const SPECS_KEY = "specs";

/**
 * Keys a command reads itself: its positional specs, and the ecosystem a
 * fixed command sets where a mixed one has a flag. A plugin's flag under
 * either would be replaced by the command's own value.
 */
const RESERVED_KEYS: ReadonlyArray<string> = [SPECS_KEY, "ecosystem"];

/**
 * The shared flag a group's ecosystem-owned flags are listed before.
 * `--platform` narrows what those flags select, so it reads after them.
 * `--timeout` opens the flags that bound a request, which read after the ones
 * that say where it goes. A group with no entry lists them after its last
 * flag, and a group of the plugin's own after every flag placed before it.
 */
const OWNED_FLAGS_BEFORE: Partial<Record<Setting.Group, string>> = {
	[Setting.Group.Selection]: "platform",
	[Setting.Group.Registry]: "timeout",
};

const positionFor = (
	descriptor: FlagDescriptor,
	placed: ReadonlyArray<readonly [string, FlagDescriptor]>,
): number => {
	const { group } = descriptor;
	const before = Setting.isGroup(group) ? OWNED_FLAGS_BEFORE[group] : undefined;
	const anchor = placed.findIndex(([key]) => key === before);
	if (anchor !== -1) return anchor;

	const last = placed.findLastIndex(([, other]) => other.group === group);
	return last === -1 ? placed.length : last + 1;
};

/**
 * One command's flags in the order `--help` lists them: `common`, with each
 * flag of `owned` placed in its group.
 *
 * Throws when two flags share a key or a name, which would leave one of them
 * unreachable, and when a flag of `owned` takes a key or the `--ecosystem`
 * name a command keeps for itself.
 */
export const mergeDescriptors = <Common extends FlagDescriptors, Owned extends FlagDescriptors>(
	common: Common,
	owned: Owned,
): Common & Owned => {
	const placed = Object.entries(common);

	for (const [key, descriptor] of Object.entries(owned)) {
		if (RESERVED_KEYS.includes(key) || RESERVED_KEYS.includes(descriptor.name)) {
			throw new Error(
				`--${descriptor.name} cannot read as "${key}": a command keeps ` +
					`${RESERVED_KEYS.map((reserved) => `"${reserved}"`).join(" and ")} for itself`,
			);
		}

		const clash = placed.some(
			([otherKey, other]) => otherKey === key || other.name === descriptor.name,
		);
		if (clash) {
			throw new Error(`two flags are named --${descriptor.name}, or read as "${key}"`);
		}
		placed.splice(positionFor(descriptor, placed), 0, [key, descriptor]);
	}

	// oxlint-disable-next-line typescript/consistent-type-assertions -- `Object.fromEntries` widens to an index signature. Without the cast a caller loses each flag's own type, which the web form maps its values from.
	return Object.fromEntries(placed) as Common & Owned;
};
