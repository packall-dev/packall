import * as Result from "effect/Result";
import semver from "semver";

import type {
	Edge,
	EdgeTarget,
	ImportGuideSection,
	InputFileOptions,
	InputFileResult,
	Layout,
	LockfileError,
	LockfileName,
	NoMatchingVersionsError,
	PackageDist,
	PackageSpec,
	PlatformFilter,
	Selector,
	UnrecognizedInputFileError,
	VersionNotFoundError,
	VersionSelection,
} from "@packall/core";
import {
	allPlatforms,
	Ecosystem,
	formatPlatformFilter,
	formatSelector,
	InvalidInputFileError,
	InvalidSpecError,
} from "@packall/core";
import { parseDependencyTarget } from "./dependency-range.js";
import type { NpmEdgeMetadata } from "./enums/edge-kind.js";
import { DirectOnlyKind, EdgeKind } from "./enums/edge-kind.js";
import { importGuideSection } from "./import-guide.js";
import { parseInputFile } from "./input-file.js";
import { distPath, fileSafeName, flatName } from "./layout.js";
import { describeError } from "./lockfile/json.js";
import { formatByLockfileName } from "./lockfile/names.js";
import type { NpmDist, NpmManifest, NpmPackument } from "./packument.js";
import type { NpmConstraints } from "./platform.js";
import { declaredPlatforms, isIncluded, matchesTarget } from "./platform.js";
import { tarballSizeBound } from "./tarball-size.js";
import { compareVersions, selectVersions } from "./versions.js";

const MAX_NAME_LENGTH = 214;

// The registry accepts URL-safe characters plus `-`, `.` and `_`.
const SEGMENT_RE = /^[a-z0-9\-._~]+$/;

const DIST_TAG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

/**
 * Validates an npm package name against the rules the registry actually
 * enforces. Returns `null` when valid, or the reason it is not.
 */
export const validatePackageName = (name: string): string | null => {
	if (name.length === 0) return "name is empty";
	if (name.length > MAX_NAME_LENGTH) {
		return `name is longer than ${MAX_NAME_LENGTH} characters`;
	}
	if (name.trim() !== name) return "name has leading or trailing whitespace";
	if (name.startsWith(".")) return "name cannot start with a period";
	if (name.startsWith("_")) return "name cannot start with an underscore";
	if (name !== name.toLowerCase()) return "name cannot contain capital letters";

	if (name.startsWith("@")) return validateScopedName(name);
	if (name.includes("/")) return "unscoped name cannot contain '/'";
	if (!SEGMENT_RE.test(name)) return "name contains illegal characters";
	return null;
};

/** The rules for `@scope/name`, past the ones every name shares. */
const validateScopedName = (name: string): string | null => {
	const slash = name.indexOf("/");
	if (slash === -1) return "scoped name is missing the '/name' part";
	const scope = name.slice(1, slash);
	const rest = name.slice(slash + 1);
	if (scope.length === 0) return "scope is empty";
	if (rest.length === 0) return "name after the scope is empty";
	if (rest.includes("/")) return "name contains more than one '/'";
	if (!SEGMENT_RE.test(scope)) return `scope "${scope}" contains illegal characters`;
	if (!SEGMENT_RE.test(rest)) return `name "${rest}" contains illegal characters`;
	return null;
};

/**
 * Parses a single npm spec, written without a prefix.
 *
 * Splitting on `@` is the fiddly part: a scoped name *starts* with `@`, so we
 * look for the last `@` that is not at index 0.
 */
const parseSpec = (raw: string): Result.Result<PackageSpec, InvalidSpecError> => {
	const input = raw.trim();
	if (input.length === 0) return Result.fail(new InvalidSpecError(raw, "spec is empty"));

	const at = input.lastIndexOf("@");
	const hasSelector = at > 0;
	const name = hasSelector ? input.slice(0, at) : input;
	const selectorText = hasSelector ? input.slice(at + 1) : "";

	const nameProblem = validatePackageName(name);
	if (nameProblem !== null) return Result.fail(new InvalidSpecError(raw, nameProblem));

	if (!hasSelector || selectorText.length === 0) {
		return Result.succeed({ name, selector: { _tag: "Tag", tag: "latest" }, raw });
	}

	return Result.map(parseSelector(raw, selectorText), (selector) => ({
		name,
		selector,
		raw,
	}));
};

/** Classifies the part after the `@` as an exact version, a range, or a dist-tag. */
const parseSelector = (raw: string, text: string): Result.Result<Selector, InvalidSpecError> => {
	// `semver.valid` only accepts a complete `x.y.z`, which is exactly the
	// "pin me to this one version" case.
	const exact = semver.valid(text, { loose: false });
	if (exact !== null) return Result.succeed({ _tag: "Exact", version: exact });

	if (semver.validRange(text, { loose: false }) !== null) {
		return Result.succeed({ _tag: "Range", range: text });
	}

	// Anything left has to be a dist-tag. Tags may not look like versions and
	// may not contain characters that would break a registry URL.
	if (!DIST_TAG_RE.test(text)) {
		return Result.fail(
			new InvalidSpecError(
				raw,
				`"${text}" is not a valid version, semver range, or dist-tag`,
			),
		);
	}
	return Result.succeed({ _tag: "Tag", tag: text });
};

type InputFileError = InvalidInputFileError | UnrecognizedInputFileError | LockfileError;

/** Whether a reader threw one of the failures it documents, which already names the file. */
const isInputFileError = (error: unknown): error is InputFileError =>
	error instanceof Error &&
	"_tag" in error &&
	(error._tag === "InvalidInputFileError" ||
		error._tag === "UnrecognizedInputFileError" ||
		error._tag === "LockfileError");

type SelectionError = VersionNotFoundError | NoMatchingVersionsError;

/** Whether `selectVersions` threw one of the failures it documents. */
const isSelectionError = (error: unknown): error is SelectionError =>
	error instanceof Error &&
	"_tag" in error &&
	(error._tag === "VersionNotFoundError" || error._tag === "NoMatchingVersionsError");

/** Which edges an npm run follows, and which platforms it keeps. */
export type NpmEcosystemOptions = {
	/**
	 * Follow `optionalDependencies`. On by default — this is where per-platform
	 * native binaries live, and omitting them is the most common reason an
	 * offline install fails on a machine other than the one that built it.
	 */
	readonly optional: boolean;
	/**
	 * Follow non-optional `peerDependencies`. On by default, because npm 7+
	 * auto-installs peers and will reach for the network if they are absent.
	 */
	readonly peer: boolean;
	/**
	 * Include the `devDependencies` of a project read from a `package.json` or
	 * a lockfile. On by default: a project without its dev tooling does not
	 * build behind the firewall. A published package's own are never followed.
	 */
	readonly dev: boolean;
	/** Which platforms optional dependencies are kept for. */
	readonly platforms: PlatformFilter;
};

/** npm's keys in the options block of a bundle's manifest. */
export type NpmManifestOptions = {
	readonly optionalDependencies: boolean;
	readonly peerDependencies: boolean;
	/** The platforms the run kept, as `--platform` spells them, or `all`. */
	readonly platforms: string;
};

/** npm's keys in a package's entry in a bundle's manifest. */
export type NpmManifestEntry = {
	/** SRI integrity string as advertised by the source registry, when present. */
	readonly integrity: string | undefined;
	/** Legacy sha1, present on older published versions. */
	readonly shasum: string | undefined;
};

export const defaultNpmEcosystemOptions: NpmEcosystemOptions = {
	optional: true,
	peer: true,
	dev: true,
	platforms: allPlatforms,
};

/** Whether `value` is a count: a whole number, zero or more, that arithmetic keeps exact. */
const isCount = (value: number | undefined): value is number =>
	value !== undefined && Number.isSafeInteger(value) && value >= 0;

/**
 * npm's rules for specs, input files, versions, edges, platforms and a
 * bundle's files, for composing into a router with `makeEcosystems`.
 *
 * Its `parseSpec` also parses a single npm spec on its own:
 * `new NpmEcosystem().parseSpec("react@18.2.0")`.
 */
export class NpmEcosystem extends Ecosystem<NpmEdgeMetadata, NpmConstraints> {
	/** npm's id, for code that names the ecosystem without building one. */
	static readonly id = "npm";

	readonly id = NpmEcosystem.id;

	readonly lockfiles: ReadonlyArray<LockfileName> = Object.entries(formatByLockfileName).map(
		([name, format]) => ({ name, format }),
	);

	readonly options: NpmEcosystemOptions;

	/** `options` default to following every edge on every platform. */
	constructor(options: Partial<NpmEcosystemOptions> = {}) {
		super();
		this.options = { ...defaultNpmEcosystemOptions, ...options };
	}

	parseSpec(text: string): Result.Result<PackageSpec, InvalidSpecError> {
		return parseSpec(text);
	}

	formatPackage(name: string, version: string): string {
		return `${name}@${version}`;
	}

	formatSpec(name: string, selector: Selector): string {
		return `${name}@${formatSelector(selector)}`;
	}

	/**
	 * Reads a package.json, or a lockfile written by npm, pnpm or bun, with
	 * `devDependencies` unless the `dev` option is off. The
	 * lockfile is recognised first, because a package-lock.json would also read
	 * as a package.json.
	 */
	readInputFile(
		filePath: string,
		content: string,
		options: InputFileOptions,
	): Result.Result<InputFileResult<NpmEdgeMetadata>, InputFileError> {
		return Result.try({
			try: () =>
				parseInputFile(filePath, content, { ...options, includeDev: this.options.dev }),
			catch: (error) =>
				isInputFileError(error)
					? error
					: new InvalidInputFileError(filePath, describeError(error), { cause: error }),
		});
	}

	/** Selects by semver: an exact version, a dist-tag, or the best match for a range. */
	selectVersions(
		packument: NpmPackument,
		selector: Selector,
		selection: VersionSelection,
	): Result.Result<ReadonlyArray<string>, SelectionError> {
		try {
			return Result.succeed(selectVersions(packument, selector, selection));
		} catch (error) {
			if (isSelectionError(error)) return Result.fail(error);
			// Anything else is a defect in the selector, not an answer, so it
			// leaves as the exception it is and the engine reports it as one.
			throw error;
		}
	}

	compareVersions(a: string, b: string): number {
		return compareVersions(a, b);
	}

	/** The version's one tarball, whose packument entry already lists its dependencies. */
	metadataFiles(manifest: NpmManifest): ReadonlyArray<PackageDist> {
		return manifest.dists;
	}

	/** Every `prod` edge, and an `optional`, `peer` or `dev` one unless the options turn it off. */
	followsEdge(edge: Edge<NpmEdgeMetadata>): boolean {
		if (edge.metadata.kind === EdgeKind.Optional) return this.options.optional;
		if (edge.metadata.kind === EdgeKind.Peer) return this.options.peer;
		if (edge.metadata.kind === DirectOnlyKind.Dev) return this.options.dev;
		return true;
	}

	edgeTarget(edge: Edge<NpmEdgeMetadata>): EdgeTarget {
		const target = parseDependencyTarget(edge.name, edge.requirement);
		return target._tag === "Unsupported"
			? { _tag: "Unsupported", reason: target.reason }
			: { _tag: "Registry", name: target.name, selector: target.selector };
	}

	/**
	 * Platform narrowing only ever applies along an optional edge. Filtering a
	 * required dependency by platform would produce a bundle that cannot install
	 * anywhere.
	 */
	includes(edge: Edge<NpmEdgeMetadata>, manifest: NpmManifest): boolean {
		return (
			edge.metadata.kind !== EdgeKind.Optional ||
			isIncluded(manifest.metadata, this.options.platforms)
		);
	}

	/**
	 * The platforms the version declares, and none when the `optional` option
	 * is off: narrowing applies along optional edges, and the run follows none.
	 */
	platformsOf(manifest: NpmManifest): ReadonlyArray<string> {
		return this.options.optional ? declaredPlatforms(manifest.metadata) : [];
	}

	/**
	 * The platforms the version declares, a Linux one as each libc its `libc`
	 * allows spells it: `linux-x64` for glibc and `linux-x64-musl` for musl,
	 * both where it names neither or both. So a file counts under each
	 * platform `--platform` keeps it for.
	 */
	override filePlatforms(manifest: NpmManifest): ReadonlyArray<string> {
		const { libc } = manifest.metadata;
		const glibc = matchesTarget({ libc }, { os: "linux", libc: "glibc" });
		const musl = matchesTarget({ libc }, { os: "linux", libc: "musl" });
		const spellings = [...(glibc || !musl ? [""] : []), ...(musl ? ["-musl"] : [])];
		return this.platformsOf(manifest).flatMap((platform) =>
			platform.startsWith("linux")
				? spellings.map((spelling) => `${platform}${spelling}`)
				: [platform],
		);
	}

	/**
	 * The tarball's size at most, from the `unpackedSize` and `fileCount` its
	 * packument gives. None where the packument leaves out either, or gives one
	 * that is not a whole number of bytes or files.
	 */
	override sizeBound(dist: PackageDist): number | undefined {
		const { unpackedSize, fileCount } = dist;
		// A packument is untrusted, and a negative or fractional count is no
		// size at all: such a file is asked about rather than bounded.
		return isCount(unpackedSize) && isCount(fileCount)
			? tarballSizeBound(unpackedSize, fileCount)
			: undefined;
	}

	/** Narrowing leaves out a package only along an optional edge, as `includes` does. */
	override narrowsAlong(edge: Edge<NpmEdgeMetadata>): boolean {
		return edge.metadata.kind === EdgeKind.Optional;
	}

	/** A version's one tarball stays wherever the version does. */
	override staysOffPlatform(): boolean {
		return true;
	}

	manifestOptions(): NpmManifestOptions {
		return {
			optionalDependencies: this.options.optional,
			peerDependencies: this.options.peer,
			platforms: formatPlatformFilter(this.options.platforms),
		};
	}

	/** The path an npm registry serves the tarball at: `<name>/-/<file>`. */
	treePath(name: string, dist: NpmDist): string {
		return distPath(name, dist);
	}

	/**
	 * `fileSafeName` under the tarball's own extension, and never the registry
	 * file name: that one drops the scope, so `@types/node` and `node` would
	 * share it.
	 */
	flatFileName(name: string, version: string): string {
		return flatName(name, version);
	}

	/** The scope's `/` becomes `-` and its `@` stays: `@types-node@20.0.0`. */
	fileSafeName(name: string, version: string): string {
		return fileSafeName(name, version);
	}

	/**
	 * How to load the tarballs into Artifactory or publish them to a registry.
	 * `flat` has its own text, because a flat directory is not a registry tree.
	 */
	importGuide(layout: Layout, packageCount: number, directory?: string): ImportGuideSection {
		return importGuideSection(layout, packageCount, directory);
	}

	/** `integrity` and `shasum`, each as the packument published it. */
	manifestEntry(dist: NpmDist): NpmManifestEntry {
		return { integrity: dist.integrity, shasum: dist.shasum };
	}
}
