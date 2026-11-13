/** A target to keep, e.g. `linux-x64`, `linux-x64-musl`, or just `linux`. */
export type PlatformTarget = {
	readonly os: string;
	/** Undefined means "every architecture for this OS". */
	readonly cpu?: string | undefined;
	/** `glibc` / `musl`. Undefined means "don't care". */
	readonly libc?: string | undefined;
};

/**
 * Which platforms a run bundles for. It is handed to each ecosystem, whose own
 * rules decide which packages it narrows: one may keep a required dependency
 * whatever it is published for.
 *
 * - `All` — narrow nothing (the default).
 * - `Targets` — the targets an ecosystem's rules narrow to. `raw` holds the
 *   values the shared vocabulary has no word for, which an ecosystem of the
 *   run reads as its own, such as a wheel tag. An ecosystem reads the ones it
 *   knows. One that knows none of them narrows by `targets` alone, and by
 *   nothing when `targets` is empty.
 */
export type PlatformFilter =
	| { readonly _tag: "All" }
	| {
			readonly _tag: "Targets";
			readonly targets: ReadonlyArray<PlatformTarget>;
			readonly raw?: ReadonlyArray<string> | undefined;
	  };

export const allPlatforms: PlatformFilter = { _tag: "All" };

/** A filter for `targets`, and for `raw` values an ecosystem reads as its own. */
export const platformTargets = (
	targets: ReadonlyArray<PlatformTarget>,
	raw: ReadonlyArray<string> = [],
): PlatformFilter => ({
	_tag: "Targets",
	targets,
	...(raw.length === 0 ? {} : { raw }),
});

/**
 * The OS names a target may carry, plus the names people actually type.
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

/** Renders a filter for the manifest and for `--dry-run` output. */
export const formatPlatformFilter = (filter: PlatformFilter): string => {
	if (filter._tag === "All") return "all";
	return [
		...filter.targets.map((target) =>
			[target.os, target.cpu, target.libc].filter((part) => part !== undefined).join("-"),
		),
		...(filter.raw ?? []),
	].join(",");
};
