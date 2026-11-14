import type { PlatformTarget } from "@packall/core";
import type { MarkerEnvironment } from "./marker.js";
import type { PythonTarget } from "./python.js";
import { compareVersions } from "./versions.js";

/** `sys.platform` on each OS where it is the same on every release of the OS. */
const SYS_PLATFORM_BY_OS: Readonly<Record<string, string | undefined>> = {
	aix: "aix",
	cygwin: "cygwin",
	darwin: "darwin",
	linux: "linux",
	win32: "win32",
};

/** `platform.system()` on each OS where it is the same on every release of the OS. */
const PLATFORM_SYSTEM_BY_OS: Readonly<Record<string, string | undefined>> = {
	aix: "AIX",
	darwin: "Darwin",
	freebsd: "FreeBSD",
	haiku: "Haiku",
	linux: "Linux",
	netbsd: "NetBSD",
	openbsd: "OpenBSD",
	sunos: "SunOS",
	win32: "Windows",
};

/**
 * `platform.machine()` for an OS and an architecture, where one spelling is
 * all a machine of that kind reports. A 32-bit ARM or x86 Linux reports one
 * of several, `armv7l` or `i686`, so it is left out. Windows reports the
 * host's processor, not the interpreter's, so a 32-bit Python on 64-bit
 * Windows says `AMD64`, and Windows is left out too.
 */
const MACHINE_BY_OS_AND_CPU: Readonly<
	Record<string, Readonly<Record<string, string | undefined>> | undefined>
> = {
	linux: {
		x64: "x86_64",
		arm64: "aarch64",
		s390x: "s390x",
		riscv64: "riscv64",
		loong64: "loongarch64",
	},
	android: { x64: "x86_64", arm64: "aarch64" },
	darwin: { x64: "x86_64", arm64: "arm64" },
};

/** What markers know of one platform target on `python`. */
const markersOfTarget = (target: PlatformTarget, python: PythonTarget): MarkerEnvironment => {
	const { os, cpu } = target;
	// Python names Android itself from 3.13 on, and Linux before.
	const android = os === "android";
	const named = android && compareVersions(python.version, "3.13") >= 0;
	const entries = {
		sys_platform: android ? (named ? "android" : "linux") : SYS_PLATFORM_BY_OS[os],
		platform_system: android ? (named ? "Android" : "Linux") : PLATFORM_SYSTEM_BY_OS[os],
		os_name: os === "win32" ? "nt" : "posix",
		platform_machine: cpu === undefined ? undefined : MACHINE_BY_OS_AND_CPU[os]?.[cpu],
	};
	return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
};

/**
 * What markers know of a platform that is any one of `targets`, on `python`:
 * `sys_platform`, `platform_system`, `os_name` and `platform_machine`, each
 * only where every target gives it the same value. A target with no
 * architecture leaves `platform_machine` out, and so do targets of two, as a
 * macOS universal wheel's are. `platform_release` and `platform_version` are
 * never known.
 */
export const platformMarkersOf = (
	targets: ReadonlyArray<PlatformTarget>,
	python: PythonTarget,
): MarkerEnvironment => {
	const [first, ...rest] = targets.map((target) => markersOfTarget(target, python));
	if (first === undefined) return {};
	return Object.fromEntries(
		Object.entries(first).filter(([name, value]) => rest.every((each) => each[name] === value)),
	);
};
