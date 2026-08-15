/**
 * Platform matching for optional dependencies.
 *
 * The default is "keep every platform" and narrowing is opt-in — see
 * `notes/requirements.md` § FR-13 for the failure mode that decides it.
 *
 * The mechanics that decision rests on are here rather than there: a package
 * declares `os`, `cpu` and `libc` in its own manifest, and this module keeps a
 * package when the filter *could* install it, not when it matches exactly.
 */

/** A target to keep, e.g. `linux-x64`, `linux-x64-musl`, or just `linux`. */
export type PlatformTarget = {
	readonly os: string;
	/** Undefined means "every architecture for this OS". */
	readonly cpu?: string | undefined;
	/** `glibc` / `musl`. Undefined means "don't care". */
	readonly libc?: string | undefined;
};

/**
 * Which platforms optional dependencies should be resolved for.
 *
 * - `All` — keep everything, regardless of `os`/`cpu`/`libc` (the default).
 * - `Targets` — keep only packages that could install on one of these.
 */
export type PlatformFilter =
	| { readonly _tag: "All" }
	| { readonly _tag: "Targets"; readonly targets: ReadonlyArray<PlatformTarget> };

/** Constraints declared by a package, as they appear in its manifest. */
export type PlatformConstraints = {
	readonly os?: ReadonlyArray<string> | undefined;
	readonly cpu?: ReadonlyArray<string> | undefined;
	readonly libc?: ReadonlyArray<string> | undefined;
};

export const allPlatforms: PlatformFilter = { _tag: "All" };

export const platformTargets = (targets: ReadonlyArray<PlatformTarget>): PlatformFilter => ({
	_tag: "Targets",
	targets,
});

/** The machine we are currently running on. */
export const currentPlatform = (): PlatformTarget => ({
	os: process.platform,
	cpu: process.arch,
});

/**
 * npm's documented `os` values, plus the names people actually type.
 *
 * An OS on its own is a valid target, so a typo has to be caught here — the
 * whole failure mode this tool exists to prevent is a bundle that looks fine
 * and installs nothing. `--platform windows` silently matching no binding at
 * all would be precisely that, so it is corrected rather than accepted.
 */
const osByAlias: Readonly<Record<string, string | undefined>> = {
	win: "win32",
	windows: "win32",
	mac: "darwin",
	macos: "darwin",
	osx: "darwin",
};

const KNOWN_OS: ReadonlySet<string> = new Set([
	"aix",
	"android",
	"cygwin",
	"darwin",
	"freebsd",
	"haiku",
	"linux",
	"netbsd",
	"openbsd",
	"sunos",
	"win32",
]);

const LIBC: ReadonlySet<string> = new Set(["musl", "glibc"]);

/**
 * Parses `linux`, `linux-x64`, `darwin-arm64`, `win32-x64`, `linux-x64-musl`,
 * `linux-musl`.
 *
 * An OS on its own means every architecture for that OS, which is almost always
 * what you want: "the Windows and Linux bindings" is a far more natural way to
 * describe a target set than enumerating four `os-arch` pairs, and it keeps
 * working when a package adds an arm64 build.
 *
 * Returns `null` rather than throwing so the CLI can report every bad value at
 * once alongside the list of accepted forms.
 */
export const parsePlatformTarget = (input: string): PlatformTarget | null => {
	const parts = input
		.trim()
		.toLowerCase()
		.split("-")
		.filter((part) => part.length > 0);
	const [rawOs, second, third] = parts;
	if (rawOs === undefined || parts.length > 3) return null;

	const os = osByAlias[rawOs] ?? rawOs;
	if (!KNOWN_OS.has(os)) return null;

	if (second === undefined) return { os };

	// `linux-musl` is an OS plus a libc, not an OS plus an architecture.
	if (third === undefined) {
		return LIBC.has(second) ? { os, libc: second } : { os, cpu: second };
	}

	if (!LIBC.has(third)) return null;
	return { os, cpu: second, libc: third };
};

/**
 * npm's `os`/`cpu`/`libc` fields use a list of allowed values, where a leading
 * `!` negates. An empty or absent list means "no constraint".
 *
 * The semantics npm implements: if any negated entry matches, reject. Otherwise
 * if there are any positive entries, at least one must match.
 */
const listAllows = (list: ReadonlyArray<string> | undefined, value: string): boolean => {
	if (list === undefined || list.length === 0) return true;

	let hasPositive = false;
	let positiveMatched = false;

	for (const entry of list) {
		const normalized = entry.trim().toLowerCase();
		if (normalized.length === 0) continue;
		if (normalized === "any" || normalized === "*") return true;

		if (normalized.startsWith("!")) {
			if (normalized.slice(1) === value) return false;
		} else {
			hasPositive = true;
			if (normalized === value) positiveMatched = true;
		}
	}

	return hasPositive ? positiveMatched : true;
};

/** Would this package install on this specific target? */
export const matchesTarget = (
	constraints: PlatformConstraints,
	target: PlatformTarget,
): boolean => {
	if (!listAllows(constraints.os, target.os)) return false;
	// An undefined cpu means the target is the whole OS, so any architecture the
	// package declares qualifies.
	if (target.cpu !== undefined && !listAllows(constraints.cpu, target.cpu)) return false;
	if (target.libc !== undefined && !listAllows(constraints.libc, target.libc)) return false;
	return true;
};

/**
 * Should this package be included, given the active filter?
 *
 * Under `All` this is unconditionally `true` — that is the whole point.
 */
export const isIncluded = (constraints: PlatformConstraints, filter: PlatformFilter): boolean => {
	if (filter._tag === "All") return true;
	return filter.targets.some((target) => matchesTarget(constraints, target));
};

/** Renders a filter for the manifest and for `--dry-run` output. */
export const formatPlatformFilter = (filter: PlatformFilter): string => {
	if (filter._tag === "All") return "all";
	return filter.targets
		.map((target) =>
			[target.os, target.cpu, target.libc].filter((part) => part !== undefined).join("-"),
		)
		.join(",");
};
