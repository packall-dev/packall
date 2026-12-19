import { OutputProblem } from "./enums/output-problem.js";
import type { PlatformFiles } from "./platform-files.js";
import { formatSize, MEGABYTE } from "./platform-files.js";
import { diagnosticText } from "./utils/diagnostic-text.js";
import { formatBytes } from "./utils/format-bytes.js";

/** Discriminant union of every failure the bundler can produce. */
export type BundlerError =
	| InvalidSpecError
	| InvalidInputFileError
	| UnrecognizedInputFileError
	| LockfileError
	| LockfileIncompleteError
	| LockfileOutOfDateError
	| RegistryUnreachableError
	| RegistryResponseUnavailableError
	| PackageNotFoundError
	| VersionNotFoundError
	| NoMatchingVersionsError
	| VersionConflictError
	| PlatformThresholdError
	| RegistryResponseError
	| AuthenticationError
	| IntegrityError
	| FilesRefusedError
	| FilesMissingError
	| ArchiveError
	| OutputError;

// Plain classes with a literal `_tag` rather than `Data.TaggedError`. They work
// with `catchTag` / `catchTags` identically, and the public error surface
// depends on no Effect helper.
abstract class BundlerErrorBase extends Error {
	abstract readonly _tag: string;
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = new.target.name;
	}
}

/** A package spec on the command line or in an input file could not be parsed. */
export class InvalidSpecError extends BundlerErrorBase {
	readonly _tag = "InvalidSpecError" as const;
	readonly spec: string;
	readonly reason: string;
	constructor(spec: string, reason: string) {
		super(`Invalid package spec ${JSON.stringify(spec)}: ${reason}`);
		this.spec = spec;
		this.reason = reason;
	}
}

/** An input file or a spec file could not be read, or holds nothing to bundle. */
export class InvalidInputFileError extends BundlerErrorBase {
	readonly _tag = "InvalidInputFileError" as const;
	readonly path: string;
	readonly reason: string;
	constructor(path: string, reason: string, options?: { cause?: unknown }) {
		super(`Cannot read specs from ${path}: ${reason}`, options);
		this.path = path;
		this.reason = reason;
	}
}

/** The selected ecosystem did not recognise the input. The caller can use this to suggest another reader. */
export class UnrecognizedInputFileError extends BundlerErrorBase {
	readonly _tag = "UnrecognizedInputFileError" as const;
	readonly path: string;
	constructor(path: string) {
		super(`Cannot read specs from ${path}: it is neither a package.json nor a lockfile`);
		this.path = path;
	}
}

/** A lockfile could not be read, or is in a format we do not support. */
export class LockfileError extends BundlerErrorBase {
	readonly _tag = "LockfileError" as const;
	readonly path: string;
	readonly reason: string;
	constructor(path: string, reason: string, options?: { cause?: unknown }) {
		// Opens with "Lockfile" so the renderer's tag prefix does not stutter, and
		// because not every reason is a read failure — "does not cover this
		// package" is about a file that read perfectly well.
		super(`Lockfile ${path}: ${reason}`, options);
		this.path = path;
		this.reason = reason;
	}
}

/**
 * The lockfile parsed, but does not pin everything the bundle needs.
 *
 * Falling back to a range here would defeat the entire point of reading a
 * lockfile — you would get a bundle that is *mostly* what CI installed, with no
 * indication of which parts were guessed. So this is fatal, and it names every
 * gap at once so one `npm install` fixes all of them.
 */
export class LockfileIncompleteError extends BundlerErrorBase {
	readonly _tag = "LockfileIncompleteError" as const;
	readonly path: string;
	readonly missing: ReadonlyArray<string>;
	constructor(
		path: string,
		missing: ReadonlyArray<string>,
		detail: string,
		remedy: string,
		resolvesFresh = true,
	) {
		const shown = missing
			.slice(0, 10)
			.map((entry) => `    ${entry}`)
			.join("\n");
		const rest = missing.length > 10 ? `\n    … and ${missing.length - 10} more` : "";
		const fresh = resolvesFresh
			? `\n  Or pass --lockfile off to resolve version ranges fresh instead.`
			: "";
		super(`${path} is incomplete — ${detail}:\n${shown}${rest}\n  ${remedy}${fresh}`);
		this.path = path;
		this.missing = missing;
	}
}

/**
 * The lockfile pins versions the registry no longer serves.
 *
 * Unpublished, or never mirrored into a private registry. Either way the
 * bundle cannot be built as specified, and quietly substituting a nearby
 * version would produce exactly the mismatch this feature exists to prevent.
 */
export class LockfileOutOfDateError extends BundlerErrorBase {
	readonly _tag = "LockfileOutOfDateError" as const;
	readonly path: string;
	/** The registry the first missing pin was asked of. */
	readonly registry: string;
	/** Each pin, with the registry that was asked for it when that is not `registry`. */
	readonly missing: ReadonlyArray<{
		readonly name: string;
		readonly version: string;
		readonly registry?: string | undefined;
	}>;
	constructor(
		path: string,
		registry: string,
		missing: ReadonlyArray<{
			readonly name: string;
			readonly version: string;
			readonly detail: string;
			/** The registry that answered for the package. Absent means `registry`. */
			readonly registry?: string | undefined;
		}>,
		resolvesFresh = true,
	) {
		const elsewhere = (entry: { readonly registry?: string | undefined }): string =>
			entry.registry === undefined || entry.registry === registry
				? ""
				: `, on ${entry.registry}`;
		const shown = missing
			.slice(0, 10)
			.map(
				(entry) =>
					`    ${entry.name}@${entry.version} — ${entry.detail}${elsewhere(entry)}`,
			)
			.join("\n");
		const rest = missing.length > 10 ? `\n    … and ${missing.length - 10} more` : "";
		super(
			`${path} pins ${missing.length} version${missing.length === 1 ? "" : "s"} ` +
				`that ${registry} does not serve:\n${shown}${rest}\n` +
				(resolvesFresh
					? `  Refresh the lockfile against this registry, or pass --lockfile off to\n` +
						`  resolve version ranges fresh instead.`
					: `  Refresh the lockfile against this registry.`),
		);
		this.path = path;
		this.registry = registry;
		this.missing = missing.map((entry) => ({
			name: entry.name,
			version: entry.version,
			registry: entry.registry,
		}));
	}
}

/**
 * The registry could not be reached at all — DNS failure, refused connection,
 * a certificate the machine does not trust, proxy blackhole, or a preflight
 * that timed out.
 *
 * This is the error that fixes "hangs forever with no network": we surface it
 * quickly and say which host we could not reach.
 */
export class RegistryUnreachableError extends BundlerErrorBase {
	readonly _tag = "RegistryUnreachableError" as const;
	readonly registry: string;
	readonly timeoutMs: number | undefined;
	/**
	 * `hint` replaces the closing line of advice.
	 *
	 * The default suits the common case and is wrong for at least one: a
	 * rejected certificate is not a network problem, and telling somebody to
	 * check their VPN sends them to look at the one thing that is working. The
	 * backend knows which failure it saw, so it is the backend that gets to say.
	 */
	constructor(
		registry: string,
		detail: string,
		options?: { cause?: unknown; timeoutMs?: number; hint?: string | undefined },
	) {
		super(
			`Cannot reach registry ${registry}: ${detail}.\n  ${options?.hint ?? NETWORK_HINT}`,
			options,
		);
		this.registry = registry;
		this.timeoutMs = options?.timeoutMs;
	}
}

const NETWORK_HINT =
	"Check your network connection, VPN, and whether the registry requires a proxy.";

/** No response was exposed, so neither an HTTP status nor a network failure can be claimed. */
export class RegistryResponseUnavailableError extends BundlerErrorBase {
	readonly _tag = "RegistryResponseUnavailableError" as const;
	readonly registry: string;
	readonly packageName: string;
	constructor(registry: string, packageName: string, options?: { cause?: unknown }) {
		super(
			`No readable response from ${registry} while fetching "${packageName}".\n` +
				`  The requested package or file may not exist, the registry may block this environment, or the network may be unavailable.\n` +
				`  Check the package name and registry access, or run the command locally for a more specific error.`,
			options,
		);
		this.registry = registry;
		this.packageName = packageName;
	}
}

/** The registry answered, but has never heard of this package. */
export class PackageNotFoundError extends BundlerErrorBase {
	readonly _tag = "PackageNotFoundError" as const;
	readonly packageName: string;
	/** The registry that was asked, or the first of them. */
	readonly registry: string;
	/** Every registry that was asked, in the order they were. */
	readonly asked: ReadonlyArray<string>;
	constructor(packageName: string, registry: string, others: ReadonlyArray<string> = []) {
		const asked = [registry, ...others];
		super(
			others.length === 0
				? `Package "${packageName}" was not found on ${registry}`
				: `Package "${packageName}" was not found on any of ${asked.join(", ")}`,
		);
		this.packageName = packageName;
		this.registry = registry;
		this.asked = asked;
	}
}

/** The package exists but the exact version requested does not. */
export class VersionNotFoundError extends BundlerErrorBase {
	readonly _tag = "VersionNotFoundError" as const;
	readonly packageName: string;
	readonly version: string;
	readonly available: ReadonlyArray<string>;
	/** The registry whose versions these are, when the package had more than one to ask. */
	readonly registry: string | undefined;
	/**
	 * The stable versions in `available`, oldest first, when the request admits
	 * no prerelease. The message then suggests the latest of these, if any.
	 */
	readonly stable: ReadonlyArray<string> | undefined;
	constructor(
		packageName: string,
		version: string,
		available: ReadonlyArray<string>,
		registry?: string,
		stable?: ReadonlyArray<string>,
	) {
		super(
			`${packageName}@${version} does not exist${onRegistry(registry)}.${recentVersions(available, stable)}`,
		);
		this.packageName = packageName;
		this.version = version;
		this.available = available;
		this.registry = registry;
		this.stable = stable;
	}
}

/**
 * A range (or dist-tag) matched nothing that is actually published, or
 * nothing that installs in the environment it was asked for.
 */
export class NoMatchingVersionsError extends BundlerErrorBase {
	readonly _tag = "NoMatchingVersionsError" as const;
	readonly packageName: string;
	readonly selector: string;
	readonly available: ReadonlyArray<string>;
	/** The registry whose versions these are, when the package had more than one to ask. */
	readonly registry: string | undefined;
	/**
	 * The stable versions in `available`, oldest first, when the request admits
	 * no prerelease. The message then suggests the latest of these, if any.
	 */
	readonly stable: ReadonlyArray<string> | undefined;
	/**
	 * The environment no version installs in, as its ecosystem names it, when
	 * versions that satisfy the selector are published for others.
	 */
	readonly environment: string | undefined;
	constructor(
		packageName: string,
		selector: string,
		available: ReadonlyArray<string>,
		registry?: string,
		environment?: string,
		stable?: ReadonlyArray<string>,
	) {
		const forEnvironment = environment === undefined ? "" : ` for ${environment}`;
		super(
			`No published version of ${packageName}${onRegistry(registry)} satisfies "${selector}"${forEnvironment}.${recentVersions(available, stable)}`,
		);
		this.packageName = packageName;
		this.selector = selector;
		this.available = available;
		this.registry = registry;
		this.stable = stable;
		this.environment = environment;
	}
}

/** One dependency on a package, as `VersionConflictError` names it. */
export type ConflictingDemand = {
	/** Who asks: a package as the run prints it, or a root's spec. */
	readonly from: string;
	/** What it asks for, as the package's ecosystem writes a spec. */
	readonly asks: string;
	/** The version that satisfies it best. */
	readonly best: string;
};

/**
 * No one version of a package satisfies every dependency on it in an
 * environment whose installer holds one version of each package.
 */
export class VersionConflictError extends BundlerErrorBase {
	readonly _tag = "VersionConflictError" as const;
	/** The package, as the run prints its name. */
	readonly packageName: string;
	/** The environment, as its ecosystem names it, or `undefined` for no one environment. */
	readonly environment: string | undefined;
	/** Each required dependency on the package, with what it asks for and its best match. */
	readonly demands: ReadonlyArray<ConflictingDemand>;
	constructor(
		packageName: string,
		environment: string | undefined,
		demands: ReadonlyArray<ConflictingDemand>,
	) {
		const listed = demands
			.map((demand) => `${demand.from} needs ${demand.asks} (best ${demand.best})`)
			.join("; ");
		const where = environment === undefined ? "" : ` for ${environment}`;
		super(
			`No version of ${packageName} satisfies every dependency on it${where}: ${listed}. ` +
				"Pin one of the packages that ask to a version whose dependency the others accept.",
		);
		this.packageName = packageName;
		this.environment = environment;
		this.demands = demands;
	}
}

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** At most this many platforms are named as fitting the limit. */
const FITTING_SHOWN = 4;

/**
 * The platforms of `files` known to fit within `limit` bytes alone, largest
 * first, as a sentence names them, or the smallest when none is. A platform
 * some of whose files have no size at all is never named, since it may not fit.
 */
const fittingPlatforms = (files: PlatformFiles, limit: number): string => {
	const measured = files.platforms.filter((platform) => platform.complete);
	const fitting = measured
		.filter((platform) => platform.bytes <= limit)
		.toSorted((a, b) => b.bytes - a.bytes || a.platform.localeCompare(b.platform));
	if (fitting.length === 0) {
		const [smallest] = measured.toSorted((a, b) => a.bytes - b.bytes);
		if (smallest === undefined) return "";
		// An upper bound over the limit does not show a platform is over it, so
		// with one among them neither the verdict nor the smallest is settled.
		return files.platforms.every((platform) => platform.exact)
			? ` No single platform fits; the smallest, ${smallest.platform}, would hold ${formatSize(smallest.bytes, smallest)}.`
			: ` No single platform is known to fit; the smallest reported, ${smallest.platform}, would hold ${formatSize(smallest.bytes, smallest)}.`;
	}
	const shown = fitting
		.slice(0, FITTING_SHOWN)
		.map((platform) => `${platform.platform} (${formatSize(platform.bytes, platform)})`);
	const more = fitting.length - shown.length;
	const listed = more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
	return ` ${fitting.length === 1 ? "This one fits" : "Each of these fits"} alone: ${listed}.`;
};

/**
 * The bundle's platform-specific files come to more than the size threshold
 * the run gave allows, even at the least they can be.
 *
 * Raised before anything is downloaded, naming the platforms that would fit
 * alone. `narrowings` are further ways to narrow the bundle, each a clause
 * naming a flag: `name fewer interpreters with --python`.
 */
export class PlatformThresholdError extends BundlerErrorBase {
	readonly _tag = "PlatformThresholdError" as const;
	readonly files: PlatformFiles;
	readonly narrowings: ReadonlyArray<string>;
	constructor(files: PlatformFiles, narrowings: ReadonlyArray<string> = []) {
		const amount = files.exact
			? formatBytes(files.bytes)
			: `at least ${formatBytes(files.exactBytes)}`;
		const several = files.platforms.length > 1;
		// With one platform left, naming platforms narrows nothing further.
		const remedies = [...(several ? ["narrow it with --platform"] : []), ...narrowings];
		const close =
			remedies.length === 0
				? "Raise --platform-threshold."
				: capitalized(`${remedies.join(", ")}, or raise --platform-threshold.`);
		super(
			`the bundle would hold ${amount} of platform-specific files for ` +
				`${several ? `${files.platforms.length} platforms` : "1 platform"}, ` +
				`over the ${files.threshold} MB that --platform-threshold allows.` +
				(several ? fittingPlatforms(files, files.threshold * MEGABYTE) : "") +
				` ${close}`,
		);
		this.files = files;
		this.narrowings = narrowings;
	}

	/** The same refusal, naming `narrowings` beside `--platform` too. */
	withNarrowings(narrowings: ReadonlyArray<string>): PlatformThresholdError {
		return new PlatformThresholdError(this.files, [...this.narrowings, ...narrowings]);
	}
}

/** The registry responded, but with something we cannot use. */
export class RegistryResponseError extends BundlerErrorBase {
	readonly _tag = "RegistryResponseError" as const;
	readonly url: string;
	readonly status: number | undefined;
	constructor(url: string, detail: string, options?: { cause?: unknown; status?: number }) {
		super(`Unexpected response from ${url}: ${detail}`, options);
		this.url = url;
		this.status = options?.status;
	}
}

/** The registry returned HTTP 401 or 403. The backend supplies any advice about access. */
export class AuthenticationError extends BundlerErrorBase {
	readonly _tag = "AuthenticationError" as const;
	readonly registry: string;
	readonly status: number;
	constructor(registry: string, status: number, packageName?: string) {
		super(
			`Registry ${registry} rejected the request with HTTP ${status}` +
				(packageName ? ` while fetching "${packageName}".` : "."),
		);
		this.registry = registry;
		this.status = status;
	}
}

/**
 * A downloaded tarball did not match the checksum the registry advertised.
 *
 * Never soft-fail this: a bundle is a supply-chain artifact and a corrupt or
 * substituted tarball is exactly what integrity checking exists to catch.
 */
export class IntegrityError extends BundlerErrorBase {
	readonly _tag = "IntegrityError" as const;
	readonly packageName: string;
	readonly version: string;
	readonly expected: string;
	readonly actual: string;
	/** The file that failed, named when the package has more than one. */
	readonly filename: string | undefined;
	constructor(
		packageName: string,
		version: string,
		expected: string,
		actual: string,
		filename?: string,
	) {
		super(
			`Integrity check failed for ${filename === undefined ? "" : `${filename} of `}${packageName}@${version}.\n` +
				`  expected: ${diagnosticText(expected)}\n` +
				`  actual:   ${actual}\n` +
				`  The download was discarded. This is either corruption in transit or a tampered artifact.`,
		);
		this.packageName = packageName;
		this.version = version;
		this.expected = expected;
		this.actual = actual;
		this.filename = filename;
	}
}

/**
 * An ecosystem refused every file of a version that installs where the run
 * targets, as when none matches a hash an input file pins for it.
 */
export class FilesRefusedError extends BundlerErrorBase {
	readonly _tag = "FilesRefusedError" as const;
	readonly packageName: string;
	readonly version: string;
	readonly reason: string;
	constructor(packageName: string, version: string, printed: string, reason: string) {
		super(`No file of ${printed} can be bundled: ${reason}`);
		this.packageName = packageName;
		this.version = version;
		this.reason = reason;
	}
}

/**
 * The files an ecosystem kept of a version leave it short of an environment
 * it was resolved in, as when only a kind of file the run's options leave
 * out installs there.
 */
export class FilesMissingError extends BundlerErrorBase {
	readonly _tag = "FilesMissingError" as const;
	readonly packageName: string;
	readonly version: string;
	readonly reason: string;
	/** The registration whose file selection left an environment uncovered. */
	readonly ecosystem?: string | undefined;
	constructor(
		packageName: string,
		version: string,
		printed: string,
		reason: string,
		ecosystem?: string,
	) {
		super(`${printed} cannot be bundled: ${reason}`);
		this.packageName = packageName;
		this.version = version;
		this.reason = reason;
		this.ecosystem = ecosystem;
	}
}

/** Something went wrong writing the `.tgz`. */
export class ArchiveError extends BundlerErrorBase {
	readonly _tag = "ArchiveError" as const;
	readonly path: string;
	constructor(path: string, detail: string, options?: { cause?: unknown }) {
		super(`Failed to create archive ${path}: ${detail}`, options);
		this.path = path;
	}
}

/** Something went wrong preparing or writing to the output directory. */
export class OutputError extends BundlerErrorBase {
	readonly _tag = "OutputError" as const;
	readonly path: string;
	/** Why the run stopped. `write` unless the constructor was told otherwise. */
	readonly problem: OutputProblem;
	/** The files, relative to `path`, that a refused run would have replaced. */
	readonly existing: ReadonlyArray<string>;
	constructor(
		path: string,
		detail: string,
		options?: {
			cause?: unknown;
			problem?: OutputProblem;
			existing?: ReadonlyArray<string>;
		},
	) {
		super(`Output error at ${path}: ${detail}`, options);
		this.path = path;
		this.problem = options?.problem ?? OutputProblem.Write;
		this.existing = options?.existing ?? [];
	}
}

const recentVersions = (
	available: ReadonlyArray<string>,
	stable: ReadonlyArray<string> = [],
): string => {
	const suggested = stable.length > 0 ? stable : available;
	if (suggested.length === 0) return "";
	const kind = suggested.length < available.length ? "stable" : "published";
	return ` Most recent ${kind} versions: ${suggested.slice(-5).join(", ")}`;
};

const onRegistry = (registry: string | undefined): string =>
	registry === undefined ? "" : ` on ${registry}`;
