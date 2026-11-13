import type { PlatformFilter, PlatformTarget } from "@packall/core";
import type { PythonTarget } from "./python.js";

/** One interpreter, ABI and platform a wheel installs on, as its file name spells them. */
export type WheelTag = {
	/** `cp312`, `py3`, `pp310`. */
	readonly python: string;
	/** `cp312`, `abi3`, `none`, `pypy310_pp73`. */
	readonly abi: string;
	/** `manylinux_2_17_x86_64`, `win_amd64`, `any`. */
	readonly platform: string;
};

/**
 * The tags a wheel's file name declares, with each compressed tag set
 * expanded, so `py2.py3-none-any` is two tags. `undefined` for a name that is
 * not a wheel's: `{name}-{version}(-{build})?-{python}-{abi}-{platform}.whl`.
 */
export const wheelTags = (filename: string): ReadonlyArray<WheelTag> | undefined => {
	if (!filename.toLowerCase().endsWith(".whl")) return undefined;
	const parts = filename.slice(0, -".whl".length).toLowerCase().split("-");
	if (parts.length !== 5 && parts.length !== 6) return undefined;
	const [pythons = "", abis = "", platforms = ""] = parts.slice(-3);
	const tags: Array<WheelTag> = [];
	for (const python of pythons.split("."))
		for (const abi of abis.split("."))
			for (const platform of platforms.split(".")) {
				if (python !== "" && abi !== "" && platform !== "")
					tags.push({ python, abi, platform });
			}
	return tags.length === 0 ? undefined : tags;
};

const PYTHON_TAG_RE = /^(py|cp|pp)(\d)(\d*)$/;
const CPYTHON_ABI_RE = /^cp(\d+)[a-z]*$/;
const PYPY_ABI_RE = /^pypy(\d+)_pp\d+$/;

/**
 * Whether a tag's interpreter and ABI install on `python`, as pip's
 * compatible tags have them: `pyX` and `pyXY` up to the series with no ABI,
 * `cpXY` with its own ABI or none, `cpXY-abi3` from `cpXY` on, and `ppXY` on
 * PyPy of the series. A `cp` tag only installs on CPython and a `pp` tag only
 * on PyPy, so `pp` never fits a target that names CPython alone. `pp3-none-any`
 * fits every PyPy release.
 *
 * A free-threaded `cp313t` wheel fits CPython 3.13, where pip on the default
 * build would not install it: `--python` cannot name a free-threaded build,
 * so its wheels are kept rather than left out of every bundle. For the same
 * reason `cpXY-abi3t`, the free-threaded stable ABI, fits as `cpXY-abi3` does.
 */
export const fitsPython = (tag: WheelTag, python: PythonTarget): boolean => {
	const [, kind, major = "", minor = ""] = PYTHON_TAG_RE.exec(tag.python) ?? [];
	const [wantedMajor = "", wantedMinor = ""] = python.version.split(".");
	if (kind === undefined || major !== wantedMajor) return false;
	const sameSeries = minor === wantedMinor;
	switch (kind) {
		case "py":
			return tag.abi === "none" && (minor === "" || Number(minor) <= Number(wantedMinor));
		case "cp":
			if (tag.abi === "abi3" || tag.abi === "abi3t")
				return minor !== "" && Number(minor) <= Number(wantedMinor);
			if (tag.abi === "none") return sameSeries;
			return sameSeries && CPYTHON_ABI_RE.exec(tag.abi)?.[1] === `${major}${minor}`;
		default:
			if (python.cpython) return false;
			// `pp3-none-any` is PyPy's own wheel for any of its releases.
			if (minor === "") return tag.abi === "none" && tag.platform === "any";
			return (
				sameSeries &&
				(tag.abi === "none" || PYPY_ABI_RE.exec(tag.abi)?.[1] === `${major}${minor}`)
			);
	}
};

/** A wheel platform tag, read into the shared vocabulary `--platform` speaks. */
type ReadPlatform = {
	readonly os: string;
	readonly cpus: ReadonlyArray<string>;
	readonly libc?: "glibc" | "musl" | undefined;
};

/** A Linux or Android architecture as a wheel spells it, as `--platform` spells it. */
const CPU_BY_ARCH: Readonly<Record<string, string | undefined>> = {
	x86_64: "x64",
	aarch64: "arm64",
	i686: "ia32",
	armv7l: "arm",
	armv6l: "arm",
	ppc64le: "ppc64",
	s390x: "s390x",
	riscv64: "riscv64",
	loongarch64: "loong64",
	arm64_v8a: "arm64",
	armeabi_v7a: "arm",
	x86: "ia32",
};

/** The architectures one macOS wheel holds, as `--platform` spells them. */
const CPUS_BY_MACOS_ARCH: Readonly<Record<string, ReadonlyArray<string> | undefined>> = {
	arm64: ["arm64"],
	x86_64: ["x64"],
	universal2: ["x64", "arm64"],
	intel: ["x64", "ia32"],
	fat64: ["x64"],
	fat3: ["x64", "ia32"],
	universal: ["x64", "ia32"],
	i386: ["ia32"],
	fat: ["ia32"],
};

const WINDOWS: Readonly<Record<string, string | undefined>> = {
	win32: "ia32",
	win_amd64: "x64",
	win_arm64: "arm64",
};

/** A family of wheel platform tags: its pattern, whose group is the architecture, and what one names. */
type PlatformFamily = {
	readonly pattern: RegExp;
	readonly read: (arch: string) => ReadPlatform | undefined;
};

const linuxOf =
	(libc: "glibc" | "musl") =>
	(arch: string): ReadPlatform | undefined => {
		const cpu = CPU_BY_ARCH[arch];
		return cpu === undefined ? undefined : { os: "linux", cpus: [cpu], libc };
	};

const PLATFORM_FAMILIES: ReadonlyArray<PlatformFamily> = [
	{ pattern: /^manylinux(?:1|2010|2014|_\d+_\d+)_([a-z0-9_]+)$/, read: linuxOf("glibc") },
	{ pattern: /^musllinux_\d+_\d+_([a-z0-9_]+)$/, read: linuxOf("musl") },
	// A plain `linux_*` wheel is built against the builder's own glibc.
	{ pattern: /^linux_([a-z0-9_]+)$/, read: linuxOf("glibc") },
	{
		pattern: /^macosx_\d+_\d+_([a-z0-9_]+)$/,
		read: (arch) => {
			const cpus = CPUS_BY_MACOS_ARCH[arch];
			return cpus === undefined ? undefined : { os: "darwin", cpus };
		},
	},
	{
		pattern: /^android_\d+_([a-z0-9_]+)$/,
		read: (arch) => {
			const cpu = CPU_BY_ARCH[arch];
			return cpu === undefined ? undefined : { os: "android", cpus: [cpu] };
		},
	},
];

/** What a wheel platform tag names in the shared vocabulary, or `undefined` for one it has no word for. */
const readPlatform = (tag: string): ReadPlatform | undefined => {
	const windows = WINDOWS[tag];
	if (windows !== undefined) return { os: "win32", cpus: [windows] };
	for (const family of PLATFORM_FAMILIES) {
		const arch = family.pattern.exec(tag)?.[1];
		if (arch !== undefined) return family.read(arch);
	}
	return undefined;
};

const fitsTarget = (read: ReadPlatform, target: PlatformTarget): boolean =>
	read.os === target.os &&
	(target.cpu === undefined || read.cpus.includes(target.cpu)) &&
	(target.libc === undefined || read.libc === target.libc);

/** A glibc, musl, macOS or Android version and the architecture a platform tag names, for ordering tags of one family. */
type VersionedPlatform = {
	readonly family: string;
	readonly version: ReadonlyArray<number>;
	readonly arch: string;
};

const MANYLINUX_LEGACY: Readonly<Record<string, ReadonlyArray<number> | undefined>> = {
	"1": [2, 5],
	"2010": [2, 12],
	"2014": [2, 17],
};

const VERSIONED_RE =
	/^(manylinux|musllinux|macosx|android)(?:_(\d+)_(\d+)|_(\d+)|(1|2010|2014))_([a-z0-9_]+)$/;

/** A platform tag whose family orders by version, or `undefined` for any other. */
const versionedPlatform = (tag: string): VersionedPlatform | undefined => {
	const [, family, major, minor, api, legacy, arch = ""] = VERSIONED_RE.exec(tag) ?? [];
	if (family === undefined) return undefined;
	if (legacy !== undefined) {
		const version = family === "manylinux" ? MANYLINUX_LEGACY[legacy] : undefined;
		return version === undefined ? undefined : { family, version, arch };
	}
	if (api !== undefined)
		return family === "android" ? { family, version: [Number(api)], arch } : undefined;
	return family === "android"
		? undefined
		: { family, version: [Number(major), Number(minor)], arch };
};

const notNewer = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean => {
	for (const [index, part] of a.entries()) {
		const other = b[index] ?? 0;
		if (part !== other) return part < other;
	}
	return true;
};

/** The macOS wheel architectures a machine of one architecture installs, as pip's compatible tags list them. */
const MACOS_INSTALLS: Readonly<Record<string, ReadonlyArray<string> | undefined>> = {
	arm64: ["arm64", "universal2"],
	x86_64: ["x86_64", "intel", "fat64", "fat3", "universal2", "universal"],
	i386: ["i386", "intel", "fat3", "fat", "universal"],
};

/**
 * Whether a wheel built for `platform` installs on the machine a raw tag,
 * `wanted`, names, as pip running there would install it: the same tag, or one
 * of the same family and architecture that asks for no newer glibc, musl,
 * macOS or Android API level. A manylinux or musllinux machine also installs a
 * plain `linux_*` wheel of its architecture, and a macOS machine a universal
 * wheel that holds its architecture. From macOS 11 a release is a major version, so
 * a wheel for `macosx_14_2` fits only a `macosx_14_2` machine.
 */
const fitsRawTag = (platform: string, wanted: string): boolean => {
	if (platform === wanted) return true;
	const want = versionedPlatform(wanted);
	// A manylinux or musllinux machine also installs a wheel built on Linux
	// for its own architecture.
	if (platform === `linux_${want?.arch}` && want?.family.endsWith("linux") === true) return true;
	const have = versionedPlatform(platform);
	if (have === undefined || want === undefined || have.family !== want.family) return false;
	const macos = have.family === "macosx";
	const arch = macos
		? (MACOS_INSTALLS[want.arch] ?? [want.arch]).includes(have.arch)
		: have.arch === want.arch;
	const [major = 0, minor = 0] = have.version;
	if (macos && major >= 11 && minor !== 0) return false;
	return arch && notNewer(have.version, want.version);
};

/**
 * Whether a wheel platform tag installs on one of the platforms `filter`
 * names. `any` installs everywhere. A shared target, `linux-x64`, takes every
 * tag of its OS, architecture and libc, so `linux-x64` takes manylinux,
 * musllinux and plain `linux_x86_64` wheels and `linux-x64-musl` musllinux
 * alone. A raw wheel tag takes what pip on that machine would install. A filter with
 * no shared target and no wheel tag, whose values are all another
 * ecosystem's, narrows nothing.
 */
export const fitsPlatforms = (platform: string, filter: PlatformFilter): boolean => {
	if (filter._tag === "All" || platform === "any") return true;
	const raw = (filter.raw ?? []).filter(isWheelPlatformTag);
	if (filter.targets.length === 0 && raw.length === 0) return true;
	const read = readPlatform(platform);
	return (
		(read !== undefined && filter.targets.some((target) => fitsTarget(read, target))) ||
		raw.some((wanted) => fitsRawTag(platform, wanted))
	);
};

/**
 * The platforms a wheel platform tag installs on, as `--platform` spells
 * them: `linux-x64` for a manylinux wheel, `linux-x64-musl` for a musllinux
 * one, `win32-x64`, `darwin-arm64`. None for `any`, and none for a tag the
 * shared vocabulary has no word for.
 */
export const platformsOfTag = (platform: string): ReadonlyArray<string> => {
	const read = readPlatform(platform);
	if (read === undefined) return [];
	const suffix = read.libc === "musl" ? "-musl" : "";
	return read.cpus.map((cpu) => `${read.os}-${cpu}${suffix}`);
};

/**
 * The machines a wheel platform tag names, as shared targets: one for
 * `manylinux_2_28_x86_64`, two for `macosx_11_0_universal2`, and none for
 * `any` or a tag the shared vocabulary has no word for.
 */
export const targetsOfTag = (platform: string): ReadonlyArray<PlatformTarget> => {
	const read = readPlatform(platform);
	if (read === undefined) return [];
	return read.cpus.map((cpu) => ({ os: read.os, cpu, libc: read.libc }));
};

const RAW_TAG_RE =
	/^(?:win32|win_amd64|win_arm64|(?:manylinux(?:1|2010|2014|_\d+_\d+)|musllinux_\d+_\d+|linux|macosx_\d+_\d+|android_\d+)_[a-z0-9_]+)$/;

/**
 * Whether a `--platform` value is a wheel platform tag for an architecture
 * PyPI knows, which it reads as the machine the tag names:
 * `manylinux_2_28_x86_64`, `manylinux2014_aarch64`, `musllinux_1_2_x86_64`,
 * `win_amd64`, `macosx_14_0_arm64`. A tag for an architecture it does not
 * know, such as `linux_x64`, is not one, so a misspelling is refused rather
 * than matching no wheel.
 */
export const isWheelPlatformTag = (value: string): boolean =>
	RAW_TAG_RE.test(value) && readPlatform(value) !== undefined;
