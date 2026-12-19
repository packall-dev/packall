import * as Result from "effect/Result";

import type {
	BuildRequirements,
	BuiltFile,
	Edge,
	EdgeTarget,
	EnvironmentClosure,
	ImportGuideSection,
	IndexFile,
	InputFileOptions,
	InputFileResult,
	Layout,
	LeftOutEnvironment,
	LockfileError,
	LockfileName,
	PackageDist,
	PlatformFilter,
	PlatformTarget,
	Selector,
	SpecParse,
	UnrecognizedInputFileError,
	VersionSelection,
} from "@packall/core";
import {
	allPlatforms,
	Ecosystem,
	formatPlatformFilter,
	formatSelector,
	InvalidInputFileError,
	NoMatchingVersionsError,
	platformTargets,
	VersionNotFoundError,
} from "@packall/core";
import { LockfileFormat } from "./enums/lockfile-format.js";
import { importGuideSection } from "./import-guide.js";
import { includedFilesOf, parseInputFile } from "./input-file.js";
import type { MarkerEnvironment } from "./marker.js";
import { evaluateMarker, parseMarker } from "./marker.js";
import type { PypiEdgeMetadata } from "./metadata/core-metadata.js";
import { formatPin } from "./names.js";
import { platformMarkersOf } from "./platform-markers.js";
import type { PypiManifest, PypiPackageMetadata, PypiPackument } from "./project-page.js";
import type { PythonTarget } from "./python.js";
import {
	environmentName,
	markerEnvironmentOf,
	parsePythonTargets,
	pythonTargetsAdmitted,
} from "./python.js";
import { parseRequirement } from "./requirement.js";
import { simpleIndex, simplePath } from "./simple-index.js";
import { parseSpec } from "./spec.js";
import {
	admitsSeries,
	asksForPrerelease,
	compareVersions,
	isPrerelease,
	isVersion,
	parseSpecifier,
	pinsOneVersion,
	pinsVersion,
	satisfies,
	selectMatching,
} from "./versions.js";
import {
	fitsPlatforms,
	fitsPython,
	isWheelPlatformTag,
	platformsOfTag,
	targetsOfTag,
	wheelTags,
} from "./wheel-tags.js";

/** PyPI's keys in a file's entry in a bundle's manifest. */
export type PypiManifestEntry = {
	/** Each digest the index published for the file, by algorithm: `{ sha256: "…" }`. */
	readonly hashes: Readonly<Record<string, string>>;
	/**
	 * A wheel's tags as its file name spells them, each compressed tag set
	 * expanded: `["py2-none-any", "py3-none-any"]`. Absent for any other file.
	 */
	readonly tags?: ReadonlyArray<string> | undefined;
};

export type PypiEcosystemOptions = {
	/**
	 * The interpreters the bundle installs into, as `parsePythonTargets` reads
	 * `--python`. Absent, every one of `PYTHON_VERSIONS`, and for each spec
	 * only those its compiled wheels serve, as `settleEnvironments` decides.
	 */
	readonly python?: ReadonlyArray<PythonTarget> | undefined;
	/**
	 * The platforms the bundle installs on, as `--platform` is read for every
	 * ecosystem, with the wheel platform tags it was given in `raw`. Absent,
	 * every platform.
	 */
	readonly platforms?: PlatformFilter | undefined;
	/**
	 * Whether the development groups of a `uv.lock` or a `pyproject.toml` are
	 * bundled. On by default.
	 */
	readonly dev?: boolean | undefined;
	/**
	 * Whether a version's sdist is bundled for an environment no wheel of it
	 * installs in. On by default, with a warning that names what building it
	 * needs. Off, such a version fails the run.
	 */
	readonly sdist?: boolean | undefined;
	/**
	 * Without explicit `python` targets, narrow `PYTHON_VERSIONS` to the series
	 * this specifier admits. Use all defaults if it is missing, invalid, or
	 * matches none of them.
	 */
	readonly requiresPython?: string | undefined;
	/**
	 * PEP 508 requirements that narrow the versions of every project they
	 * name, wherever their markers hold, as a requirements file's `-c` does. A constraint adds no project to the bundle.
	 */
	readonly constraints?: ReadonlyArray<string> | undefined;
	/**
	 * The hashes a version's files must have, by the version as
	 * `formatPackage` writes it, `requests==2.32.3`: for each line that pins
	 * it, its marker and its hashes, each as `algorithm:digest`. A file is
	 * bundled only where one of the hashes of a line whose marker can hold
	 * matches a hash the index publishes for it, and a version none of whose
	 * files matches fails the run.
	 */
	readonly hashes?:
		| ReadonlyMap<
				string,
				ReadonlyArray<{
					readonly marker: string | undefined;
					readonly hashes: ReadonlyArray<string>;
				}>
		  >
		| undefined;
};

type PythonFrom = "--python" | "requires-python" | "default";

type Constraint = {
	readonly name: string;
	readonly specifier: string;
	readonly marker: string | undefined;
};

/** The constraints of `texts` that narrow anything, each read as a PEP 508 requirement. */
const constraintsOf = (texts: ReadonlyArray<string>): ReadonlyArray<Constraint> =>
	texts.flatMap((text) => {
		const requirement = parseRequirement(text);
		return requirement === undefined ||
			requirement.url !== undefined ||
			requirement.specifier === ""
			? []
			: {
					name: requirement.name,
					specifier: requirement.specifier,
					marker: requirement.marker,
				};
	});

const pythonOf = (
	options: PypiEcosystemOptions,
): { readonly python: ReadonlyArray<PythonTarget>; readonly from: PythonFrom } => {
	if (options.python !== undefined) return { python: options.python, from: "--python" };
	const admitted = pythonTargetsAdmitted(options.requiresPython);
	return admitted === undefined || admitted.length === 0
		? { python: Result.getOrThrow(parsePythonTargets([])), from: "default" }
		: { python: admitted, from: "requires-python" };
};

/** One line's hashes, lowercased, under its marker. */
type Pin = { readonly marker: string | undefined; readonly hashes: ReadonlySet<string> };

const hashAccepted = (dist: PackageDist, accepted: ReadonlySet<string>): boolean =>
	dist.hashes.some(({ algorithm, digest }) =>
		accepted.has(`${algorithm.toLowerCase()}:${digest.toLowerCase()}`),
	);

type InputFileError = InvalidInputFileError | UnrecognizedInputFileError | LockfileError;

const isInputFileError = (error: unknown): error is InputFileError =>
	error instanceof Error &&
	"_tag" in error &&
	(error._tag === "InvalidInputFileError" ||
		error._tag === "UnrecognizedInputFileError" ||
		error._tag === "LockfileError");

type Environment = {
	readonly python: PythonTarget;
	/**
	 * The platforms its files install on: one of those the run targets, which
	 * its name says, or every one the run targets where it reads none.
	 */
	readonly platforms: PlatformFilter;
	readonly markers: MarkerEnvironment;
};

/**
 * Each platform of `filter` that PyPI reads, as a filter of its own, with the
 * shared targets it stands for: each shared target in the order given, then
 * each wheel platform tag. None for a filter that narrows nothing of PyPI's.
 */
const platformsRead = (
	filter: PlatformFilter,
): ReadonlyArray<{
	readonly filter: PlatformFilter;
	readonly targets: ReadonlyArray<PlatformTarget>;
}> =>
	filter._tag === "All"
		? []
		: [
				...filter.targets.map((target) => ({
					filter: platformTargets([target]),
					targets: [target],
				})),
				...(filter.raw ?? []).filter(isWheelPlatformTag).map((tag) => ({
					filter: platformTargets([], [tag]),
					targets: targetsOfTag(tag),
				})),
			];

// What a marker knows where no environment is chosen, as for a lockfile's
// graph: only which extras were asked for.
const NO_ENVIRONMENT: MarkerEnvironment = {};

/** A missing marker passes. An unreadable marker or an undecidable comparison yields `undefined`. */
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

// The archive formats pip builds from. An `.egg` or an `.exe` is neither a
// wheel nor an sdist, and pip installs neither.
const SDIST_RE = /\.(?:tar(?:\.(?:gz|bz2|xz|lz|lzma))?|tgz|tbz|txz|tlz|zip)$/i;

const isSdist = (dist: PackageDist): boolean => SDIST_RE.test(dist.filename);

/** Where a file may install: an interpreter, or every one where it is `undefined`, on some of `platforms`. */
type Fit = {
	readonly python: PythonTarget | undefined;
	readonly platforms: PlatformFilter;
};

/**
 * The wheels of `dists` that install in `fit`, whether one of them installs
 * on CPython there, and where none does, the first sdist that installs there.
 * An interpreter that is not CPython alone is CPython by default, as pip is,
 * so a PyPy wheel does not stand in for it.
 */
const filesFor = (
	manifest: PypiManifest,
	dists: ReadonlyArray<PackageDist>,
	{ python, platforms }: Fit,
): {
	readonly wheels: ReadonlyArray<PackageDist>;
	readonly served: boolean;
	readonly sdist: PackageDist | undefined;
} => {
	const fitting = dists.filter((dist) => fileInstalls(manifest, dist, python, platforms));
	const wheels = fitting.filter(isWheel);
	const cpython = python === undefined ? undefined : { ...python, cpython: true };
	const served = wheels.some((dist) => fileInstalls(manifest, dist, cpython, platforms));
	return { wheels, served, sdist: served ? undefined : fitting.find(isSdist) };
};

/** Whether a version publishes a wheel tied to an interpreter's ABI or to a platform. */
const publishesCompiledWheels = (manifest: PypiManifest): boolean =>
	manifest.dists.some((dist) =>
		(wheelTags(dist.filename) ?? []).some(
			(tag) => tag.abi !== "none" || tag.platform !== "any",
		),
	);

const notYanked = (packument: PypiPackument): ReadonlyArray<string> =>
	Object.entries(packument.versions).flatMap(([version, manifest]) =>
		manifest.metadata.yanked ? [] : version,
	);

/** The final releases among `available`, or `undefined` when the request admits prereleases. */
const suggestable = (
	available: ReadonlyArray<string>,
	selector: Selector,
	{ includePrerelease }: VersionSelection,
): ReadonlyArray<string> | undefined => {
	const asked =
		selector._tag === "Exact"
			? isPrerelease(selector.version)
			: asksForPrerelease(
					parseSpecifier(selector._tag === "Range" ? selector.range : "") ?? [],
				);
	return includePrerelease || asked
		? undefined
		: available.filter((version) => isVersion(version) && !isPrerelease(version));
};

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
 * of each project. Under `options.platforms`, each interpreter is an
 * environment on each platform it names, `Python 3.12 on linux-x64`. A
 * version is selected for an environment only when one of its files installs
 * there, as pip has it: its own `requires-python` admits some release of that
 * series, and a wheel's tags name the interpreter, its ABI and the
 * environment's platform, or one of `options.platforms` where the
 * environment names none. A `requires-python` that is absent or does not
 * read admits every interpreter. An sdist counts on every platform once its
 * `requires-python` admits the interpreter, though that does not promise it
 * builds there. A bundle holds the wheels of a version that install in one
 * of the environments it was selected for, and its sdist for an environment
 * none of them serves on CPython, unless `options.sdist` is off.
 *
 * Without `options.python`, each version of a spec keeps only the
 * interpreters its compiled wheels serve: an interpreter is left out for it
 * when a version its closure holds there publishes wheels tied to an ABI or a
 * platform and none that installs there. A version that would be left with no
 * interpreter keeps every one it was resolved for.
 *
 * A dependency's environment marker is evaluated with the extras its package
 * was asked for, by a spec or a dependency, and with what the environment
 * tells: the interpreter's series, its implementation for a `cp` tag, and
 * under `options.platforms` what the platform tells, such as `sys_platform`
 * and `os_name`. A marker on what the environment does not tell is not
 * decided. One that cannot hold is not followed, and one that holds wherever
 * the environment runs is required. One the environment does not decide is
 * followed, and the walk carries on without it when it cannot be resolved. A
 * spec's marker decides the environments the spec is resolved for, in the
 * same way. Its input files are a `pylock.toml`, a `uv.lock`, a
 * `pyproject.toml`, which bundles through the lock beside it or above it or
 * else resolves its ranges, and any text as a requirements file.
 */
export class PypiEcosystem extends Ecosystem<PypiEdgeMetadata, PypiPackageMetadata> {
	static readonly id = "pypi";

	readonly id = PypiEcosystem.id;

	/** `pylock.toml` first, as the standard lock. */
	readonly lockfiles: ReadonlyArray<LockfileName> = [
		{ name: "pylock.toml", format: LockfileFormat.Pylock },
		{ name: "uv.lock", format: LockfileFormat.Uv },
	];

	/** An interpreter's environment holds one version of each project. */
	override readonly installsOneVersion = true;

	readonly #python: ReadonlyArray<PythonTarget>;
	/** Whether `options.python` named the interpreters, which then are never narrowed. */
	readonly #pythonGiven: boolean;
	readonly #pythonFrom: PythonFrom;
	readonly #constraints: ReadonlyArray<Constraint>;
	/** The lines that pin each version with hashes, by `formatPackage`. */
	readonly #hashes: ReadonlyMap<string, ReadonlyArray<Pin>>;
	readonly #platforms: PlatformFilter;
	readonly #environments: ReadonlyMap<string, Environment>;
	readonly #dev: boolean;
	readonly #sdist: boolean;

	constructor(options: PypiEcosystemOptions = {}) {
		super();
		this.#dev = options.dev ?? true;
		this.#sdist = options.sdist ?? true;
		const { python: interpreters, from } = pythonOf(options);
		this.#python = interpreters;
		this.#pythonGiven = from === "--python";
		this.#pythonFrom = from;
		this.#constraints = constraintsOf(options.constraints ?? []);
		this.#hashes = new Map(
			[...(options.hashes ?? [])].map(([key, pins]) => [
				key,
				pins.map(({ marker, hashes }) => ({
					marker,
					hashes: new Set(hashes.map((hash) => hash.toLowerCase())),
				})),
			]),
		);
		this.#platforms = options.platforms ?? allPlatforms;
		const platforms = platformsRead(this.#platforms);
		this.#environments = new Map(
			this.#python.flatMap((python): ReadonlyArray<readonly [string, Environment]> => {
				const markers = markerEnvironmentOf(python);
				if (platforms.length === 0) {
					return [
						[environmentName(python), { python, platforms: this.#platforms, markers }],
					];
				}
				return platforms.map(({ filter, targets }) => [
					`${environmentName(python)} on ${formatPlatformFilter(filter)}`,
					{
						python,
						platforms: filter,
						markers: { ...markers, ...platformMarkersOf(targets, python) },
					},
				]);
			}),
		);
	}

	/**
	 * One for each interpreter, newest first: `Python 3.12`, or `CPython 3.12`
	 * for a `cp` tag. Under `options.platforms`, one for each interpreter on
	 * each platform, the shared targets in the order given and then the wheel
	 * platform tags: `Python 3.12 on linux-x64`.
	 */
	override environments(): ReadonlyArray<string> {
		return [...this.#environments.keys()];
	}

	/**
	 * Without `options.python`, every environment of an interpreter a version
	 * of the closure does not serve: one that publishes wheels tied to
	 * an ABI or a platform, in one of the interpreter's environments, and none
	 * that installs there. With it, none.
	 */
	override settleEnvironments(
		closures: ReadonlyArray<EnvironmentClosure<PypiEdgeMetadata, PypiPackageMetadata>>,
	): ReadonlyArray<LeftOutEnvironment> {
		if (this.#pythonGiven) return [];
		const unserved = new Map<string, string>();
		for (const { environment, manifests } of closures) {
			const known =
				environment === undefined ? undefined : this.#environments.get(environment);
			if (known === undefined || unserved.has(known.python.version)) continue;
			const lacking = manifests.find(
				(manifest) =>
					publishesCompiledWheels(manifest) &&
					!manifest.dists.some(
						(dist) =>
							isWheel(dist) &&
							fileInstalls(manifest, dist, known.python, known.platforms),
					),
			);
			if (lacking !== undefined) {
				unserved.set(
					known.python.version,
					`${this.formatPackage(lacking.name, lacking.version)} publishes compiled wheels, and none for ${environment}`,
				);
			}
		}
		return closures.flatMap(({ environment }) => {
			const known =
				environment === undefined ? undefined : this.#environments.get(environment);
			const reason = known === undefined ? undefined : unserved.get(known.python.version);
			return environment === undefined || reason === undefined ? [] : { environment, reason };
		});
	}

	/** Whether a spec's marker can hold on the environment's interpreter. */
	override conditionHolds(condition: string, environment: string | undefined): boolean {
		return markerHolds(condition, this.#markersIn(environment), []) !== false;
	}

	/**
	 * The interpreter and the platforms of `environment`, or, where it is
	 * `undefined`, no one interpreter and every platform the run targets.
	 */
	#fitOf(environment: string | undefined): Fit {
		const known = environment === undefined ? undefined : this.#environments.get(environment);
		return known ?? { python: undefined, platforms: this.#platforms };
	}

	/** The names `environments` stand for, `undefined` for every one the run resolves for. */
	#named(environments: ReadonlyArray<string | undefined>): ReadonlyArray<string> {
		return [
			...new Set(
				environments.flatMap((environment) =>
					environment === undefined ? [...this.#environments.keys()] : environment,
				),
			),
		];
	}

	#installs(manifest: PypiManifest, environment: string | undefined): boolean {
		const { python, platforms } = this.#fitOf(environment);
		return manifest.dists.some((dist) => fileInstalls(manifest, dist, python, platforms));
	}

	/**
	 * What a message calls `environment`, which names its platform where it
	 * has one, or with no environment the platforms the run targets.
	 */
	#where(environment: string | undefined): string | undefined {
		if (environment !== undefined) return environment;
		return this.#platforms._tag === "All" ? undefined : formatPlatformFilter(this.#platforms);
	}

	#markersIn(environment: string | undefined): MarkerEnvironment {
		const known = environment === undefined ? undefined : this.#environments.get(environment);
		return known?.markers ?? NO_ENVIRONMENT;
	}

	parseSpec(text: string): SpecParse {
		return parseSpec(text);
	}

	formatPackage(name: string, version: string): string {
		return formatPin(name, version);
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

	/**
	 * Reads a `pylock.toml` or a `uv.lock`; a `pyproject.toml`, which a lock
	 * beside it or above it pins; or any other text as a requirements file,
	 * which no lock pins, with the files its `-r` and `-c` lines include. Each
	 * development group of a lock or a `pyproject.toml` is bundled unless the
	 * `dev` option is off. A requirements file whose every requirement is
	 * pinned with `==` and `--hash` reads as a lock.
	 *
	 * Its `settings` carry the file's `requires-python`, its constraints and
	 * its hashes, which `options.requiresPython`, `options.constraints` and
	 * `options.hashes` take back.
	 */
	readInputFile(
		filePath: string,
		content: string,
		options: InputFileOptions,
	): Result.Result<InputFileResult<PypiEdgeMetadata>, InputFileError> {
		return Result.try({
			try: () => parseInputFile(filePath, content, { ...options, includeDev: this.#dev }),
			catch: (error) =>
				isInputFileError(error)
					? error
					: new InvalidInputFileError(filePath, String(error), { cause: error }),
		});
	}

	/** The files a requirements file's `-r` and `-c` lines include, as written. */
	override includedFiles(_filePath: string, content: string): ReadonlyArray<string> {
		return includedFilesOf(content);
	}

	/**
	 * The specifier `selector` sets with the constraints on `name` whose markers
	 * hold in `environment`, or `selector` itself where none applies or it is
	 * `Exact`. A marker the environment does not decide, such as a platform's
	 * where the run names none, applies no constraint.
	 */
	#constrained(name: string, selector: Selector, environment: string | undefined): Selector {
		if (selector._tag === "Exact") return selector;
		const markers = this.#markersIn(environment);
		const clauses = this.#constraints.flatMap((constraint) =>
			constraint.name === name && markerHolds(constraint.marker, markers, []) === true
				? constraint.specifier
				: [],
		);
		if (clauses.length === 0) return selector;
		const own = selector._tag === "Range" ? [selector.range] : [];
		return { _tag: "Range", range: [...own, ...clauses].join(",") };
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
	 * that installs in the environment: on its interpreter, or on some
	 * interpreter without one, and on its platform, or on one of the platforms
	 * the run targets where it names none. Each of `options.constraints` on the
	 * project whose marker holds in the environment narrows a specifier or a
	 * bare name further, and a bare name still takes one version.
	 *
	 * Fails with `VersionNotFoundError` when no version has an `Exact` key,
	 * and with `NoMatchingVersionsError` when no version satisfies a
	 * specifier, naming the environment and the platforms when versions that
	 * satisfy it install only elsewhere.
	 */
	selectVersions(
		packument: PypiPackument,
		asked: Selector,
		selection: VersionSelection,
	): Result.Result<ReadonlyArray<string>, VersionNotFoundError | NoMatchingVersionsError> {
		const selector = this.#constrained(packument.name, asked, selection.environment);
		const available = Object.keys(packument.versions).toSorted(compareVersions);
		if (selector._tag === "Exact") {
			return Object.hasOwn(packument.versions, selector.version)
				? Result.succeed([selector.version])
				: Result.fail(
						new VersionNotFoundError(
							packument.name,
							selector.version,
							available,
							undefined,
							suggestable(available, selector, selection),
						),
					);
		}

		const { environment } = selection;
		const fit = this.#fitOf(environment);
		const fitting =
			fit.python === undefined && fit.platforms._tag === "All"
				? available
				: available.filter((version) => {
						const manifest = packument.versions[version];
						return manifest !== undefined && this.#installs(manifest, environment);
					});
		// A bare name narrowed by a constraint still takes one version.
		const within = asked._tag === "Range" ? selection : { ...selection, all: false };
		const selected = selectSpecified(packument, fitting, selector, within);
		if (selected.length > 0) return Result.succeed(selected);
		const elsewhere =
			fitting.length < available.length &&
			selectSpecified(packument, available, selector, within).length > 0;
		return Result.fail(
			new NoMatchingVersionsError(
				packument.name,
				formatSelector(selector),
				available,
				undefined,
				elsewhere ? this.#where(environment) : undefined,
				suggestable(available, selector, selection),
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

	/**
	 * The wheels that install in `environment` first, then the other wheels,
	 * then the rest, each in the page's order. Where no wheel installs there,
	 * another wheel's dependencies stand in for the sdist's, since reading an
	 * sdist downloads the whole of it.
	 */
	metadataFiles(
		manifest: PypiManifest,
		environment: string | undefined,
	): ReadonlyArray<PackageDist> {
		const { python, platforms } = this.#fitOf(environment);
		const fits = (dist: PackageDist) => fileInstalls(manifest, dist, python, platforms);
		const wheels = manifest.dists.filter(isWheel);
		return [
			...wheels.filter(fits),
			...wheels.filter((dist) => !fits(dist)),
			...manifest.dists.filter((dist) => !isWheel(dist)),
		];
	}

	/**
	 * For each environment one of `environments` stands for, with its name and
	 * where its files install, the files it may hold: every file, or for a
	 * version `options.hashes` pins, those with a published hash that a line
	 * whose marker can hold there pins. `undefined` stands for every
	 * environment the run resolves for.
	 */
	#candidates(
		manifest: PypiManifest,
		environments: ReadonlyArray<string | undefined>,
	): ReadonlyArray<{
		readonly name: string;
		readonly fit: Fit;
		readonly dists: ReadonlyArray<PackageDist>;
	}> {
		const pins = this.#hashes.get(this.formatPackage(manifest.name, manifest.version));
		return this.#named(environments).map((name) => {
			const fit = this.#fitOf(name);
			if (pins === undefined) return { name, fit, dists: manifest.dists };
			const accepted = this.#acceptedIn(pins, name);
			return {
				name,
				fit,
				dists: manifest.dists.filter((dist) => hashAccepted(dist, accepted)),
			};
		});
	}

	/** The hashes of the lines of `pins` whose marker can hold in `environment`. */
	#acceptedIn(pins: ReadonlyArray<Pin>, environment: string): ReadonlySet<string> {
		const markers = this.#markersIn(environment);
		return new Set(
			pins.flatMap(({ marker, hashes }) =>
				markerHolds(marker, markers, []) === false ? [] : Array.from(hashes),
			),
		);
	}

	/**
	 * The files `filesFor` picks in each of `environments`, with its sdist
	 * where `sdist` allows it, in the page's order.
	 */
	#selected(
		manifest: PypiManifest,
		environments: ReadonlyArray<string | undefined>,
		sdist: boolean,
	): ReadonlyArray<PackageDist> {
		const picked = new Set(
			this.#candidates(manifest, environments).flatMap(({ fit, dists }) => {
				const chosen = filesFor(manifest, dists, fit);
				return sdist && chosen.sdist !== undefined
					? chosen.wheels.concat(chosen.sdist)
					: chosen.wheels;
			}),
		);
		return manifest.dists.filter((dist) => picked.has(dist));
	}

	/**
	 * The files to bundle for `environments`, each on its interpreter and
	 * platform: the wheels whose tags fit, and where none of them installs on
	 * CPython, one sdist, unless `options.sdist` is off. A file installs only
	 * where its `requires-python` admits the interpreter. `undefined` stands
	 * for every environment the run resolves for. A version `options.hashes`
	 * pins chooses among the files with a published hash that a line pins
	 * where the line's marker can hold.
	 */
	override bundledFiles(
		manifest: PypiManifest,
		environments: ReadonlyArray<string | undefined>,
	): ReadonlyArray<PackageDist> {
		return this.#selected(manifest, environments, this.#sdist);
	}

	/**
	 * Why no file of a version `options.hashes` pins is bundled: none installs
	 * where the run targets, no pinning line applies there, or no hash the
	 * index publishes for a file matches one pinned where that file installs.
	 * A pinned version never falls back to every file. A pinned sdist that
	 * `options.sdist` leaves out is for `filesMissing` to name.
	 */
	override filesRefused(
		manifest: PypiManifest,
		environments: ReadonlyArray<string | undefined>,
	): string | undefined {
		const pins = this.#hashes.get(this.formatPackage(manifest.name, manifest.version));
		if (pins === undefined || this.#selected(manifest, environments, true).length > 0) {
			return undefined;
		}
		if (!this.#installsIn(manifest, environments)) {
			return "none of its files installs where the run targets, and a version the input file pins with hashes is never bundled with all of them instead";
		}
		const accepted = new Set(
			this.#named(environments).flatMap((name) => Array.from(this.#acceptedIn(pins, name))),
		);
		if (accepted.size === 0) {
			return "no line of the input file that pins it with hashes applies where the run targets";
		}
		return `no hash the index publishes for its files matches one the input file pins where that file installs (${[...accepted].join(", ")})`;
	}

	/** Whether a file of `manifest` installs in one of `environments`, whatever its hashes. */
	#installsIn(manifest: PypiManifest, environments: ReadonlyArray<string | undefined>): boolean {
		return this.#named(environments).some((name) => {
			const { python, platforms } = this.#fitOf(name);
			return manifest.dists.some((dist) => fileInstalls(manifest, dist, python, platforms));
		});
	}

	/**
	 * With `options.sdist` off, the environments of `environments` where no
	 * wheel installs on CPython, naming the sdist that would serve them.
	 */
	override filesMissing(
		manifest: PypiManifest,
		environments: ReadonlyArray<string | undefined>,
	): string | undefined {
		if (this.#sdist) return undefined;
		const lacking = this.#candidates(manifest, environments).flatMap(({ name, fit, dists }) => {
			const { served, sdist } = filesFor(manifest, dists, fit);
			return served ? [] : { name, sdist };
		});
		if (lacking.length === 0) return undefined;
		const sdists = [...new Set(lacking.flatMap(({ sdist }) => sdist?.filename ?? []))];
		const leftOut =
			sdists.length === 0
				? ""
				: `, and --no-sdist leaves out its sdist ${sdists.join(", ")}, which pip would build`;
		if (!manifest.dists.some(isWheel)) return `it publishes no wheel${leftOut}.`;
		const where = lacking.map(({ name }) => name).join(", ");
		const there = leftOut === "" ? "" : `${leftOut} there`;
		const drop = leftOut === "" ? "" : ", or drop --no-sdist";
		return `no wheel of it installs on ${where}${there}. Name the interpreters its wheels serve with --python, or the platforms with --platform${drop}.`;
	}

	/**
	 * Each sdist of `manifest` that serves an environment of `environments`
	 * no wheel of `manifest` serves, with those environments. A version
	 * `options.hashes` pins chooses among the files pinned in each.
	 */
	override builtFiles(
		manifest: PypiManifest,
		environments: ReadonlyArray<string | undefined>,
	): ReadonlyArray<BuiltFile> {
		const where = new Map<PackageDist, Array<string>>();
		for (const { name, fit, dists } of this.#candidates(manifest, environments)) {
			const { sdist } = filesFor(manifest, dists, fit);
			if (sdist !== undefined) where.set(sdist, [...(where.get(sdist) ?? []), name]);
		}
		return [...where].map(([dist, named]) => ({ dist, environments: named }));
	}

	/**
	 * That the package has no wheel for the environments `file` is bundled
	 * for, so its sdist is, which pip builds to install it, with what the
	 * build needs, which no bundle holds for it.
	 */
	override builtFileWarning(
		printed: string,
		manifest: PypiManifest,
		file: BuiltFile,
		requirements: BuildRequirements,
	): string {
		const lacks = manifest.dists.some(isWheel)
			? `no wheel for ${file.environments.join(", ")}`
			: "no wheel that installs where it is bundled";
		const lead = `${printed} has ${lacks}, so its sdist ${file.dist.filename} is bundled, and pip builds it to install it.`;
		if (requirements._tag === "Unknown") {
			return `${lead} What the build needs, which packall does not bundle for it, could not be read: ${requirements.reason}.`;
		}
		if (requirements.requirements.length === 0)
			return `${lead} It declares no build requirements.`;
		const needs = requirements.requirements.map((requirement) => JSON.stringify(requirement));
		return `${lead} The build needs ${needs.join(", ")}, which packall does not bundle for it.`;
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

	/**
	 * Every dependency whose marker can hold for a package asked for with
	 * `extras` in `environment`, or, where it is `undefined`, as for a
	 * lockfile's edges, in one of the environments the run resolves for.
	 */
	followsEdge(
		edge: Edge<PypiEdgeMetadata>,
		extras: ReadonlyArray<string>,
		environment: string | undefined,
	): boolean {
		const { marker } = edge.metadata;
		if (environment !== undefined) {
			return markerHolds(marker, this.#markersIn(environment), extras) !== false;
		}
		return [...this.#environments.values()].some(
			({ markers }) => markerHolds(marker, markers, extras) !== false,
		);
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
		return [...new Set(manifest.dists.flatMap((dist) => this.filePlatforms(manifest, dist)))];
	}

	/**
	 * The platforms one file is built for, spelled as `platformsOf` spells
	 * them: those its wheel tags name. A pure-Python wheel and an sdist name
	 * none.
	 */
	override filePlatforms(_manifest: PypiManifest, dist: PackageDist): ReadonlyArray<string> {
		return [
			...new Set(
				(wheelTags(dist.filename) ?? []).flatMap((tag) => platformsOfTag(tag.platform)),
			),
		];
	}

	/**
	 * The interpreters of `environments` the bundle installs into, under
	 * `python`, each as it was asked for; under `pythonFrom`, `--python` where
	 * `options.python` named them, `requires-python` where
	 * `options.requiresPython` narrowed them, and `default` where they are
	 * what the default kept; the platforms, under `platforms`, as npm writes them;
	 * and under `sdist` whether an sdist is bundled where no wheel installs.
	 * An environment that is `undefined` stands for every interpreter.
	 */
	manifestOptions(environments: ReadonlyArray<string | undefined>): {
		readonly python: ReadonlyArray<string>;
		readonly pythonFrom: PythonFrom;
		readonly platforms: string;
		readonly sdist: boolean;
	} {
		const every = environments.includes(undefined);
		const held = new Set(
			environments.flatMap(
				(environment) =>
					(environment === undefined
						? undefined
						: this.#environments.get(environment)?.python.version) ?? [],
			),
		);
		return {
			python: this.#python.flatMap((python) =>
				every || held.has(python.version) ? python.asked : [],
			),
			pythonFrom: this.#pythonFrom,
			platforms: formatPlatformFilter(this.#platforms),
			sdist: this.#sdist,
		};
	}

	/**
	 * The file's place in a PEP 503 index, under the name the index served it
	 * as and beside its project's page: `simple/requests/<file>`.
	 */
	treePath(name: string, dist: PackageDist): string {
		return simplePath(name, dist);
	}

	/** Relative links let the index move with the bundle. A file link includes a digest when pip can use one. */
	override indexFiles(manifests: ReadonlyArray<PypiManifest>): ReadonlyArray<IndexFile> {
		return simpleIndex(manifests);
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

	/** How pip installs the files, in `flat` from their one directory and otherwise from the index. */
	importGuide(
		layout: Layout,
		packageCount: number,
		directory?: string,
		fileReport?: string,
	): ImportGuideSection {
		return importGuideSection(layout, packageCount, directory, fileReport);
	}

	/** The file's digests, as the index published them, and a wheel's tags. */
	manifestEntry(dist: PackageDist): PypiManifestEntry {
		const tags = wheelTags(dist.filename);
		return {
			hashes: Object.fromEntries(dist.hashes.map((hash) => [hash.algorithm, hash.digest])),
			...(tags === undefined
				? {}
				: { tags: tags.map((tag) => `${tag.python}-${tag.abi}-${tag.platform}`) }),
		};
	}
}
