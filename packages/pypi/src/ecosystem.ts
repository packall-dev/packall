import * as Result from "effect/Result";

import type {
	Edge,
	EdgeTarget,
	ImportGuideSection,
	InvalidSpecError,
	Layout,
	LockfileName,
	PackageDist,
	PackageSpec,
	PlatformFilter,
	Selector,
	VersionSelection,
} from "@packall/core";
import {
	allPlatforms,
	Ecosystem,
	formatPlatformFilter,
	formatSelector,
	InvalidInputFileError,
	NoMatchingVersionsError,
	VersionNotFoundError,
} from "@packall/core";
import { importGuideSection } from "./import-guide.js";
import type { MarkerEnvironment } from "./marker.js";
import { evaluateMarker, parseMarker } from "./marker.js";
import type { PypiEdgeMetadata } from "./metadata/core-metadata.js";
import { normalizeName } from "./names.js";
import type { PypiManifest, PypiPackageMetadata, PypiPackument } from "./project-page.js";
import type { PythonTarget } from "./python.js";
import { environmentName, markerEnvironmentOf, parsePythonTargets } from "./python.js";
import { parseSpec } from "./spec.js";
import {
	admitsSeries,
	compareVersions,
	isPrerelease,
	parseSpecifier,
	pinsOneVersion,
	pinsVersion,
	satisfies,
	selectMatching,
} from "./versions.js";
import { fitsPlatforms, fitsPython, platformsOfTag, wheelTags } from "./wheel-tags.js";

/** PyPI's keys in a file's entry in a bundle's manifest. */
export type PypiManifestEntry = {
	/** Each digest the index published for the file, by algorithm: `{ sha256: "…" }`. */
	readonly hashes: Readonly<Record<string, string>>;
};

/** How `PypiEcosystem` is built for a run. */
export type PypiEcosystemOptions = {
	/**
	 * The interpreters the bundle installs into, as `parsePythonTargets` reads
	 * `--python`. Absent, every one of `PYTHON_VERSIONS`.
	 */
	readonly python?: ReadonlyArray<PythonTarget> | undefined;
	/**
	 * The platforms the bundle installs on, as `--platform` is read for every
	 * ecosystem, with the wheel platform tags it was given in `raw`. Absent,
	 * every platform.
	 */
	readonly platforms?: PlatformFilter | undefined;
};

/** One environment the run resolves for, by the name `environments` gives it. */
type Environment = {
	readonly python: PythonTarget;
	readonly markers: MarkerEnvironment;
};

// What a marker knows where no environment is chosen, as for a lockfile's
// graph: only which extras were asked for.
const NO_ENVIRONMENT: MarkerEnvironment = {};

/** Whether a marker holds in `markers` for a package asked for with `extras`, or `undefined` when the environment decides. */
const markerHolds = (
	marker: string | undefined,
	markers: MarkerEnvironment,
	extras: ReadonlyArray<string>,
): boolean | undefined => {
	if (marker === undefined) return true;
	const read = parseMarker(marker);
	return read === undefined ? undefined : evaluateMarker(read, markers, extras);
};

/** Whether a file's `requires-python` admits `python`. */
const admitsPython = (requires: string | undefined, python: PythonTarget): boolean => {
	// An unreadable value admits every interpreter, as pip ignores it.
	const specifier =
		requires === undefined || requires === "" ? undefined : parseSpecifier(requires);
	return specifier === undefined || admitsSeries(specifier, python.version);
};

/**
 * Whether a file of `manifest` installs on `python`, or on some interpreter
 * where it is `undefined`, and on one of `platforms`: its `requires-python`
 * admits the interpreter and, for a wheel, one of its tags fits both.
 */
const fileInstalls = (
	manifest: PypiManifest,
	dist: PackageDist,
	python: PythonTarget | undefined,
	platforms: PlatformFilter,
): boolean => {
	const requires = manifest.metadata.requiresPython[dist.tarball];
	if (python !== undefined && !admitsPython(requires, python)) return false;
	const tags = wheelTags(dist.filename);
	// An sdist builds wherever it is installed, and a wheel whose name does not
	// read is kept rather than guessed about.
	if (tags === undefined) return true;
	return tags.some(
		(tag) =>
			(python === undefined || fitsPython(tag, python)) &&
			fitsPlatforms(tag.platform, platforms),
	);
};

const withExtras = (name: string, extras: ReadonlyArray<string>): string =>
	extras.length === 0 ? name : `${name}[${extras.join(",")}]`;

const isWheel = (dist: PackageDist): boolean => dist.filename.toLowerCase().endsWith(".whl");

/** The versions a page lists that are not yanked. */
const notYanked = (packument: PypiPackument): ReadonlyArray<string> =>
	Object.entries(packument.versions).flatMap(([version, manifest]) =>
		manifest.metadata.yanked ? [] : version,
	);

/** The versions a specifier or a bare name selects among `listed`, newest first. */
const selectSpecified = (
	packument: PypiPackument,
	listed: ReadonlyArray<string>,
	selector: Exclude<Selector, { readonly _tag: "Exact" }>,
	selection: VersionSelection,
): ReadonlyArray<string> => {
	const specifier = parseSpecifier(selector._tag === "Range" ? selector.range : "");
	if (specifier === undefined) return [];
	const heldBack = selector._tag === "Tag" && !selection.includePrerelease;
	const live = new Set(notYanked(packument));
	const candidates = listed.filter(
		(version) => live.has(version) && (!heldBack || !isPrerelease(version)),
	);
	const spellingsOf = (version: string) =>
		packument.versions[version]?.metadata.spellings ?? [version];
	const unyanked = selectMatching(
		candidates,
		specifier,
		selection.includePrerelease,
		spellingsOf,
	);
	const matches =
		unyanked.length === 0 && pinsOneVersion(specifier)
			? selectMatching(listed, specifier, selection.includePrerelease, spellingsOf)
			: unyanked;
	return selection.all && selector._tag === "Range"
		? matches.slice(0, selection.maxVersions)
		: matches.slice(0, 1);
};

/**
 * PyPI's rules for specs, versions, dependencies and a bundle's files, for
 * composing into a router with `makeEcosystems`.
 *
 * A spec is a project's name, with its extras if any, with or without a PEP
 * 440 specifier, and with an environment marker if any. A specifier takes its newest
 * release that is not yanked, and a prerelease only where PEP 440 admits one.
 *
 * A bundle installs into each interpreter of `options.python`, and each is an
 * environment resolved on its own, in which an installation holds one version
 * of each project. A version is selected for an interpreter only when one of
 * its files installs there, as pip has it: its own `requires-python` admits
 * some release of that series, and a wheel's tags name the interpreter, its
 * ABI and one of the platforms of `options.platforms`. A `requires-python`
 * that is absent or does not read admits every interpreter. An sdist counts
 * on every platform once its `requires-python` admits the interpreter, though
 * that does not promise it builds there. A bundle holds the files of a
 * version that install in one of the environments it was selected for.
 *
 * A dependency's environment marker is evaluated with the extras its package
 * was asked for, by a spec or a dependency, and with what the interpreter
 * tells: its series, and its implementation for a `cp` tag. A marker on the
 * platform is not decided, even under `options.platforms`, which narrows
 * files and not markers. One that cannot hold is not followed, and one that holds wherever
 * the interpreter runs is required. One the platform decides is followed,
 * and the walk carries on without it when it cannot be resolved. A spec's
 * marker decides the interpreters the spec is resolved for, in the same way.
 * It reads no input file.
 */
export class PypiEcosystem extends Ecosystem<PypiEdgeMetadata, PypiPackageMetadata> {
	/** PyPI's id, for code that names the ecosystem without building one. */
	static readonly id = "pypi";

	readonly id = PypiEcosystem.id;

	readonly lockfiles: ReadonlyArray<LockfileName> = [];

	/** An interpreter's environment holds one version of each project. */
	override readonly installsOneVersion = true;

	readonly #python: ReadonlyArray<PythonTarget>;
	readonly #platforms: PlatformFilter;
	readonly #environments: ReadonlyMap<string, Environment>;

	constructor(options: PypiEcosystemOptions = {}) {
		super();
		this.#python = options.python ?? Result.getOrThrow(parsePythonTargets([]));
		this.#platforms = options.platforms ?? allPlatforms;
		this.#environments = new Map(
			this.#python.map((python) => [
				environmentName(python),
				{ python, markers: markerEnvironmentOf(python) },
			]),
		);
	}

	/** One for each interpreter, newest first: `Python 3.12`, or `CPython 3.12` for a `cp` tag. */
	override environments(): ReadonlyArray<string> {
		return [...this.#environments.keys()];
	}

	/** Whether a spec's marker can hold on the environment's interpreter. */
	override conditionHolds(condition: string, environment: string | undefined): boolean {
		return markerHolds(condition, this.#markersIn(environment), []) !== false;
	}

	/** Whether one of a version's files installs on `python`, or on some interpreter where it is `undefined`. */
	#installs(manifest: PypiManifest, python: PythonTarget | undefined): boolean {
		return manifest.dists.some((dist) => fileInstalls(manifest, dist, python, this.#platforms));
	}

	/** What a message calls `environment` with the platforms the run targets: `Python 3.12 on linux-x64`. */
	#where(environment: string | undefined): string | undefined {
		const platforms =
			this.#platforms._tag === "All" ? undefined : formatPlatformFilter(this.#platforms);
		if (environment === undefined || platforms === undefined) return environment ?? platforms;
		return `${environment} on ${platforms}`;
	}

	#markersIn(environment: string | undefined): MarkerEnvironment {
		const known = environment === undefined ? undefined : this.#environments.get(environment);
		return known?.markers ?? NO_ENVIRONMENT;
	}

	parseSpec(text: string): Result.Result<PackageSpec, InvalidSpecError> {
		return parseSpec(text);
	}

	formatPackage(name: string, version: string): string {
		return `${name}==${version}`;
	}

	/**
	 * A version as `requests==2.32.3`, a specifier after the name, `idna<4,>=2.5`,
	 * and a bare name alone, each with its extras after the name,
	 * `requests[socks]>=2.31`, and its marker after a semicolon:
	 * `tomli>=1.1; python_version < "3.11"`.
	 */
	formatSpec(
		name: string,
		selector: Selector,
		extras: ReadonlyArray<string>,
		marker: string | undefined,
	): string {
		const asked = withExtras(name, extras);
		const when = marker === undefined ? "" : `; ${marker}`;
		switch (selector._tag) {
			case "Exact":
				return `${asked}==${selector.version}${when}`;
			case "Range":
				return `${asked}${selector.range}${when}`;
			case "Tag":
				return `${asked}${when}`;
		}
	}

	/** Refuses every file: no Python input file is read yet. */
	readInputFile(filePath: string): Result.Result<never, InvalidInputFileError> {
		return Result.fail(
			new InvalidInputFileError(filePath, "Python input files are not supported yet"),
		);
	}

	/**
	 * The listed version an `Exact` selector keys, yanked or not. The walk asks
	 * for a selected version this way, and a spec never reads as one. For a PEP
	 * 440 specifier, the newest version it admits that is not yanked. One `==` or
	 * `===` without a wildcard takes a yanked version only when no other satisfies
	 * it, as PEP 592 has it. `==1.0` takes `1.0.0` or `1.0+cpu`, and `===` compares
	 * against the spellings the index's file names use. A prerelease counts when
	 * `selection` admits them, when the specifier names one, or when no final
	 * release satisfies it. With `selection.all`, every such version, newest first.
	 * A bare name takes the newest final release that is not yanked, or a
	 * prerelease when `selection` admits them, and never expands.
	 *
	 * A specifier and a bare name select only among the versions with a file
	 * that installs on the environment's interpreter, or on some interpreter
	 * without one, and on one of the platforms the run targets.
	 *
	 * Fails with `VersionNotFoundError` when no version has an `Exact` key,
	 * and with `NoMatchingVersionsError` when no version satisfies a
	 * specifier, naming the environment and the platforms when versions that
	 * satisfy it install only elsewhere.
	 */
	selectVersions(
		packument: PypiPackument,
		selector: Selector,
		selection: VersionSelection,
	): Result.Result<ReadonlyArray<string>, VersionNotFoundError | NoMatchingVersionsError> {
		const available = Object.keys(packument.versions).toSorted(compareVersions);
		if (selector._tag === "Exact") {
			return Object.hasOwn(packument.versions, selector.version)
				? Result.succeed([selector.version])
				: Result.fail(
						new VersionNotFoundError(packument.name, selector.version, available),
					);
		}

		const { environment } = selection;
		const python =
			environment === undefined ? undefined : this.#environments.get(environment)?.python;
		const fitting =
			python === undefined && this.#platforms._tag === "All"
				? available
				: available.filter((version) => {
						const manifest = packument.versions[version];
						return manifest !== undefined && this.#installs(manifest, python);
					});
		const selected = selectSpecified(packument, fitting, selector, selection);
		if (selected.length > 0) return Result.succeed(selected);
		const elsewhere =
			fitting.length < available.length &&
			selectSpecified(packument, available, selector, selection).length > 0;
		return Result.fail(
			new NoMatchingVersionsError(
				packument.name,
				formatSelector(selector),
				available,
				undefined,
				elsewhere ? this.#where(environment) : undefined,
			),
		);
	}

	/** A bare name names every version, and a pin the versions PEP 440 calls equal to it. */
	override namesVersion(selector: Selector, version: string): boolean {
		if (selector._tag !== "Range") {
			return selector._tag === "Tag" || selector.version === version;
		}
		const specifier = parseSpecifier(selector.range);
		return specifier !== undefined && pinsVersion(specifier, version);
	}

	/** Orders versions by PEP 440. Text PEP 440 cannot read sorts before every version. */
	compareVersions(a: string, b: string): number {
		return compareVersions(a, b);
	}

	/** Wheels first, in the page's order, then the rest. A wheel's metadata is the cheapest to read. */
	metadataFiles(manifest: PypiManifest): ReadonlyArray<PackageDist> {
		return [
			...manifest.dists.filter(isWheel),
			...manifest.dists.filter((dist) => !isWheel(dist)),
		];
	}

	/**
	 * The files that install in one of `environments`, on one of the platforms
	 * the run targets: a wheel whose tags fit, and an sdist, each only where its
	 * `requires-python` admits the interpreter. Where `environments` holds
	 * `undefined`, a file that installs on some interpreter is kept.
	 */
	override bundledFiles(
		manifest: PypiManifest,
		environments: ReadonlyArray<string | undefined>,
	): ReadonlyArray<PackageDist> {
		const pythons = environments.map((environment) =>
			environment === undefined ? undefined : this.#environments.get(environment)?.python,
		);
		return manifest.dists.filter((dist) =>
			pythons.some((python) => fileInstalls(manifest, dist, python, this.#platforms)),
		);
	}

	/**
	 * The versions every one of `selectors` admits together, best first: the
	 * specifiers joined into one set, so PEP 440's prerelease rule is applied to
	 * the set, as pip applies it to the requirements on one project. An exact
	 * selector keeps its version only where every specifier admits it.
	 */
	override sharedVersions(
		packument: PypiPackument,
		selectors: ReadonlyArray<Selector>,
		selection: VersionSelection,
	): ReadonlyArray<string> {
		if (selectors.some((selector) => selector._tag === "Tag")) {
			return super.sharedVersions(packument, selectors, selection);
		}
		const exact = new Set(
			selectors.flatMap((selector) => (selector._tag === "Exact" ? selector.version : [])),
		);
		const range = selectors
			.flatMap((selector) => (selector._tag === "Range" ? selector.range : []))
			.join(",");
		if (exact.size > 1) return [];
		const [pinned] = exact;
		if (pinned !== undefined) {
			const specifier = parseSpecifier(range);
			const spellings = packument.versions[pinned]?.metadata.spellings;
			return specifier !== undefined &&
				spellings !== undefined &&
				satisfies(pinned, specifier, spellings)
				? [pinned]
				: [];
		}
		const selected = this.selectVersions(
			packument,
			{ _tag: "Range", range },
			{ ...selection, all: true, maxVersions: undefined },
		);
		return Result.isSuccess(selected) ? selected.success : [];
	}

	/** Every dependency whose marker can hold for a package asked for with `extras` in `environment`. */
	followsEdge(
		edge: Edge<PypiEdgeMetadata>,
		extras: ReadonlyArray<string>,
		environment: string | undefined,
	): boolean {
		return markerHolds(edge.metadata.marker, this.#markersIn(environment), extras) !== false;
	}

	/**
	 * A dependency whose marker holds for a package asked for with `extras` in
	 * `environment`, wherever its interpreter runs.
	 */
	override requiresEdge(
		edge: Edge<PypiEdgeMetadata>,
		extras: ReadonlyArray<string>,
		environment: string | undefined,
	): boolean {
		return markerHolds(edge.metadata.marker, this.#markersIn(environment), extras) === true;
	}

	/**
	 * The project, its specifier and the extras the dependency asks for. A
	 * direct reference, or a specifier PEP 440 cannot read, is `Unsupported`.
	 */
	edgeTarget(edge: Edge<PypiEdgeMetadata>): EdgeTarget {
		if (edge.metadata.url !== undefined) {
			return { _tag: "Unsupported", reason: "a direct reference" };
		}
		if (parseSpecifier(edge.requirement) === undefined) {
			return { _tag: "Unsupported", reason: "not a PEP 440 version specifier" };
		}
		return {
			_tag: "Registry",
			name: edge.name,
			selector: { _tag: "Range", range: edge.requirement },
			...(edge.metadata.extras.length === 0 ? {} : { features: edge.metadata.extras }),
		};
	}

	includes(): boolean {
		return true;
	}

	/**
	 * The platforms a version's wheels are built for, as `--platform` spells
	 * them: `linux-x64` for a manylinux wheel, `linux-x64-musl` for a musllinux
	 * one, `win32-x64`, `darwin-arm64`. A pure-Python wheel and an sdist name
	 * none.
	 */
	platformsOf(manifest: PypiManifest): ReadonlyArray<string> {
		const named = manifest.dists.flatMap((dist) =>
			(wheelTags(dist.filename) ?? []).flatMap((tag) => platformsOfTag(tag.platform)),
		);
		return [...new Set(named)];
	}

	/**
	 * The interpreters the bundle installs into, under `python`, each as it was
	 * asked for, and the platforms, under `platforms`, as npm writes them.
	 */
	manifestOptions(): {
		readonly python: ReadonlyArray<string>;
		readonly platforms: string;
	} {
		return {
			python: this.#python.map((python) => python.asked),
			platforms: formatPlatformFilter(this.#platforms),
		};
	}

	/** The project's directory, by its normalized name, and the file's own name: `requests/<file>`. */
	treePath(name: string, dist: PackageDist): string {
		return `${normalizeName(name)}/${dist.filename}`;
	}

	/**
	 * The file's name as the index served it, unchanged. pip reads a wheel's
	 * name to decide which environments it installs into.
	 */
	flatFileName(_name: string, _version: string, dist: PackageDist): string {
		return dist.filename;
	}

	/** The package as it prints: `requests==2.32.3`. */
	fileSafeName(name: string, version: string): string {
		return this.formatPackage(name, version);
	}

	/** How pip installs the files, in `flat` from one directory and otherwise from one per project. */
	importGuide(layout: Layout, packageCount: number): ImportGuideSection {
		return importGuideSection(layout, packageCount);
	}

	/** The file's digests, as the index published them. */
	manifestEntry(dist: PackageDist): PypiManifestEntry {
		return {
			hashes: Object.fromEntries(dist.hashes.map((hash) => [hash.algorithm, hash.digest])),
		};
	}
}
