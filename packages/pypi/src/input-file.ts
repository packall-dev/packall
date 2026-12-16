import * as Option from "effect/Option";
import { parse as parseToml } from "smol-toml";

import type {
	InputFileOptions,
	InputFileResult,
	LockedEdge,
	LockedTree,
	PackageSpec,
} from "@packall/core";
import {
	InputFileKind,
	InvalidInputFileError,
	isRecord,
	lockedKey,
	UnrecognizedInputFileError,
} from "@packall/core";
import { mergeEdges } from "./lockfile/edges.js";
import { parsePylock } from "./lockfile/pylock.js";
import { parseUvLock } from "./lockfile/uv.js";
import type { PypiEdgeMetadata } from "./metadata/core-metadata.js";
import { REQUIRES_LABEL } from "./metadata/core-metadata.js";
import { formatPin, normalizeName } from "./names.js";
import type { Requirement } from "./requirement.js";
import { parseRequirement } from "./requirement.js";
import type { RequirementLine } from "./requirements-file.js";
import {
	includedPaths,
	isOptionOnlyRequirements,
	readRequirementsFile,
	withoutCredentials,
} from "./requirements-file.js";
import type { Pyproject } from "./schemas/locks.js";
import { decodePyproject } from "./schemas/locks.js";
import type { PypiFileOptions } from "./settings.js";
import { PypiFileSettings, settingsOf } from "./settings.js";
import { parseSpecifier, satisfies } from "./versions.js";

export type PypiInputFileOptions = InputFileOptions & {
	/** Whether a lock's or a `pyproject.toml`'s development groups are bundled. */
	readonly includeDev: boolean;
};

/**
 * A file name that says its content is TOML, so a parse failure is the file's
 * fault. Any other `.lock` may be a requirements file.
 */
const TOML_NAME_RE = /(?:\.toml|(?:^|[\\/])(?:uv|poetry|pdm)\.lock)$/i;

/** What a lock of requirements pinned with `==` and `--hash` calls its tool. */
export const REQUIREMENTS_FORMAT = "requirements";

const readToml = (filePath: string, content: string): Record<string, unknown> | undefined => {
	try {
		return parseToml(content);
	} catch (error) {
		if (!TOML_NAME_RE.test(filePath)) return undefined;
		throw new InvalidInputFileError(
			filePath,
			`not valid TOML — ${error instanceof Error ? error.message : String(error)}`,
			{
				cause: error,
			},
		);
	}
};

/**
 * The files a requirements file includes with `-r` and `-c`, as written, and
 * none for JSON or TOML documents unless every line is a single-line quoted
 * requirements option assignment with an include (such as `-r="base.txt"`).
 * The content decides, not the name, since a file `-r` names is requirements
 * text whatever it is called.
 */
export const includedFilesOf = (content: string): ReadonlyArray<string> => {
	if (content.trim().startsWith("{")) return [];
	try {
		const document = parseToml(content);
		const stringsOnly = Object.values(document).every((value) => typeof value === "string");
		return stringsOnly && isOptionOnlyRequirements(content) ? includedPaths(content) : [];
	} catch {
		return includedPaths(content);
	}
};

const requiresPythonOf = (document: Record<string, unknown>): string | undefined => {
	const value = document["requires-python"];
	return typeof value === "string" ? value : undefined;
};

/**
 * Parses the content of an input file: a `pylock.toml`, a `uv.lock`, a
 * `pyproject.toml`, or any other text as a requirements file.
 *
 * Throws `UnrecognizedInputFileError` for JSON that is not a `Pipfile.lock`,
 * for TOML in a `.toml` file or a uv, Poetry or PDM lock that is none of them,
 * and for text no line of which reads. Throws `InvalidInputFileError` for an
 * empty file, for a `.toml` file or one of those locks that is not TOML, for a `poetry.lock`, a `pdm.lock`,
 * a `Pipfile`, a `Pipfile.lock`, Python code or a `.py` file, and a
 * `pyproject.toml` whose dependencies only Poetry declares, each naming what
 * to pass instead, and for a requirements file with a line that does not read
 * or nothing to bundle. Throws `LockfileError` for a lock that cannot be read.
 */
export const parseInputFile = (
	filePath: string,
	content: string,
	options: PypiInputFileOptions,
): InputFileResult<PypiEdgeMetadata> => {
	const trimmed = content.trim();
	if (trimmed.length === 0) throw new InvalidInputFileError(filePath, "file is empty");
	if (trimmed.startsWith("{")) return fromJson(filePath, trimmed);

	const document = readToml(filePath, content);
	const read = document === undefined ? undefined : fromToml(filePath, document, options);
	if (read !== undefined) return read;
	if (TOML_NAME_RE.test(filePath)) throw new UnrecognizedInputFileError(filePath);
	return fromText(filePath, content, options);
};

/** A `Pipfile.lock` is refused by name; any other JSON is no file PyPI reads. */
const fromJson = (filePath: string, content: string): never => {
	let document: unknown;
	try {
		document = JSON.parse(content);
	} catch {
		throw new UnrecognizedInputFileError(filePath);
	}
	if (isRecord(document) && isRecord(document["_meta"]) && Object.hasOwn(document, "default")) {
		throw new InvalidInputFileError(
			filePath,
			"a Pipfile.lock — it is not read yet. Export its pins with " +
				"`pipenv requirements --hash > requirements.txt` and pass that.",
		);
	}
	throw new UnrecognizedInputFileError(filePath);
};

const PIPFILE_KEYS = ["packages", "dev-packages", "source", "requires"];
const PYPROJECT_KEYS = ["project", "build-system", "tool", "dependency-groups"];

/** What a TOML document reads as, or `undefined` for one that is no file PyPI knows. */
const fromToml = (
	filePath: string,
	document: Record<string, unknown>,
	options: PypiInputFileOptions,
): InputFileResult<PypiEdgeMetadata> | undefined => {
	const requiresPython = requiresPythonOf(document);
	if (Object.hasOwn(document, "lock-version")) {
		return fromLockfile(parsePylock(filePath, document), { requiresPython });
	}
	if (typeof document["version"] === "number" && Array.isArray(document["package"])) {
		const { importer, includeDev } = options;
		const read = (dev: boolean) =>
			parseUvLock(filePath, document, { importer, includeDev: dev });
		const lock = read(includeDev);
		// Once uv paths through local projects merge, a root no longer records
		// which development groups reached it. Select again from the document.
		return fromLockfile(lock, { requiresPython }, () => (includeDev ? read(false) : lock));
	}

	const metadata = document["metadata"];
	if (isRecord(metadata) && Array.isArray(document["package"])) {
		const tool = Object.hasOwn(metadata, "lock_version") ? "pdm.lock" : "poetry.lock";
		throw new InvalidInputFileError(
			filePath,
			`a ${tool} — it is not read yet. Pass a pylock.toml or a uv.lock instead.`,
		);
	}

	if (PYPROJECT_KEYS.some((key) => Object.hasOwn(document, key))) {
		return fromPyproject(filePath, document, options);
	}
	if (PIPFILE_KEYS.some((key) => Object.hasOwn(document, key))) {
		throw new InvalidInputFileError(
			filePath,
			"a Pipfile, which is not read. Export what its lock pins with " +
				"`pipenv requirements --hash > requirements.txt` and pass that.",
		);
	}
	return undefined;
};

const fromLockfile = (
	lockfile: LockedTree<PypiEdgeMetadata>,
	options: PypiFileOptions,
	production?: () => LockedTree,
): InputFileResult<PypiEdgeMetadata> => {
	const file = withSettings(options);
	return {
		kind: InputFileKind.Lockfile,
		specs: lockfile.roots.map((root) => ({
			name: root.name,
			selector: { _tag: "Exact", version: root.version },
			raw: `${root.name}==${root.version}`,
		})),
		warnings: lockfile.warnings,
		// A host can receive the tree alone. The command also reads settings from the file.
		lockfile: {
			...lockfile,
			...(production ? { settings: new PypiFileSettings(options, production) } : file),
		},
		...file,
	};
};

const withSettings = (options: PypiFileOptions): { readonly settings?: unknown } => {
	const settings = settingsOf(options);
	return settings === undefined ? {} : { settings };
};

const specOf = (requirement: Requirement, raw: string): PackageSpec => ({
	name: requirement.name,
	selector:
		requirement.specifier === ""
			? { _tag: "Tag", tag: "latest" }
			: { _tag: "Range", range: requirement.specifier },
	...(requirement.extras.length === 0 ? {} : { features: requirement.extras }),
	...(requirement.marker === undefined ? {} : { condition: requirement.marker }),
	raw,
});

/** Whether every entry of a uv source names an index, which `--registry` stands in for. */
const fromIndex = (source: unknown): boolean =>
	(Array.isArray(source) ? source : [source]).every(
		(entry) => isRecord(entry) && Object.hasOwn(entry, "index"),
	);

/** The projects `[tool.uv.sources]` names, and those of them it takes from no index. */
const sourcesOf = (
	pyproject: Pyproject | undefined,
): { readonly sourced: ReadonlySet<string>; readonly unindexed: ReadonlySet<string> } => {
	const sources = Object.entries(pyproject?.tool?.uv?.sources ?? {});
	return {
		sourced: new Set(sources.map(([name]) => normalizeName(name))),
		unindexed: new Set(
			sources.flatMap(([name, source]) => (fromIndex(source) ? [] : normalizeName(name))),
		),
	};
};

/** The names of `dependencies` with no marker, no direct reference and no uv source. */
const requiredOf = (
	dependencies: ReadonlyArray<string>,
	sourced: ReadonlySet<string>,
): ReadonlyArray<string> =>
	dependencies.flatMap((line) => {
		const requirement = parseRequirement(line);
		if (requirement === undefined) return [];
		const { name, marker, url } = requirement;
		return marker !== undefined || url !== undefined || sourced.has(name) ? [] : name;
	});

/**
 * The tables whose requirements are a `pyproject.toml`'s roots, each with the
 * name a warning gives it: its dependencies, each extra, each development
 * group with `includeDev`, and its build requirements.
 */
const rootTablesOf = (
	pyproject: Pyproject | undefined,
	includeDev: boolean,
): ReadonlyArray<readonly [string, ReadonlyArray<string>]> => [
	["[project].dependencies", pyproject?.project?.dependencies ?? []],
	...Object.entries(pyproject?.project?.["optional-dependencies"] ?? {}).map(
		([extra, lines]) => [`[project.optional-dependencies].${extra}`, lines] as const,
	),
	...(includeDev ? Object.entries(pyproject?.["dependency-groups"] ?? {}) : []).map(
		([group, lines]) => [`[dependency-groups].${group}`, lines] as const,
	),
	["[build-system].requires", pyproject?.["build-system"]?.requires ?? []],
];

const whyNotBundled = (
	requirement: Requirement | undefined,
	unindexed: ReadonlySet<string>,
): string | undefined => {
	if (requirement === undefined || parseSpecifier(requirement.specifier) === undefined) {
		return "is not a PEP 508 requirement";
	}
	if (requirement.url !== undefined) return "is a direct reference, which no index serves";
	if (unindexed.has(requirement.name)) return "comes from [tool.uv.sources], not an index";
	return undefined;
};

/** A warning for each table of dependencies `[project].dynamic` leaves to the build backend. */
const dynamicWarnings = (dynamic: ReadonlyArray<string>): Array<string> =>
	["dependencies", "optional-dependencies"].flatMap((field) =>
		dynamic.includes(field)
			? `[project].dynamic: the build backend fills ${field}, which packall does not run — ` +
				"not bundled. Pass the project's lock, or the file the backend reads them from."
			: [],
	);

const declaredByPoetry = (pyproject: Pyproject | undefined): boolean =>
	pyproject?.project?.dependencies === undefined &&
	Object.keys(pyproject?.tool?.poetry?.dependencies ?? {}).some(
		(name) => name.toLowerCase() !== "python",
	);

/**
 * The specs a table of a `pyproject.toml` lists, less the project's own
 * name, and a warning for each line no index serves.
 */
const specsOfTable = (
	table: string,
	lines: ReadonlyArray<string>,
	self: string | undefined,
	unindexed: ReadonlySet<string>,
): { readonly specs: ReadonlyArray<PackageSpec>; readonly warnings: ReadonlyArray<string> } => {
	const specs: Array<PackageSpec> = [];
	const warnings: Array<string> = [];
	for (const line of lines) {
		const requirement = parseRequirement(line);
		const why = whyNotBundled(requirement, unindexed);
		if (why !== undefined) {
			warnings.push(`${table}: ${withoutCredentials(line.trim())} ${why} — not bundled`);
		} else if (requirement !== undefined && requirement.name !== self) {
			specs.push(specOf(requirement, line.trim()));
		}
	}
	return { specs, warnings };
};

/**
 * A `pyproject.toml`'s roots are its `[project].dependencies`, every extra in
 * `[project.optional-dependencies]`, every group in `[dependency-groups]`
 * unless `includeDev` is off, and `[build-system].requires`, so the project
 * builds where the bundle installs. A requirement on the project itself, as an
 * extra that names others has, is left out, since every extra is a root.
 *
 * `required` holds the names of `[project].dependencies` that every lock of
 * the project pins from an index: those without a marker, a direct reference
 * or a uv source of their own. A table `[project].dynamic` names is filled by
 * the build backend, which is not run, so it is a warning.
 */
const fromPyproject = (
	filePath: string,
	document: Record<string, unknown>,
	options: PypiInputFileOptions,
): InputFileResult<PypiEdgeMetadata> => {
	const pyproject = Option.getOrUndefined(decodePyproject(document));
	if (declaredByPoetry(pyproject)) {
		throw new InvalidInputFileError(
			filePath,
			"a Poetry project — [tool.poetry.dependencies] is in Poetry's own version syntax, " +
				"which is not read. Declare the dependencies under [project], or export them with " +
				"`poetry export -f requirements.txt -o requirements.txt` and pass that.",
		);
	}
	const project = pyproject?.project;
	const self = project?.name === undefined ? undefined : normalizeName(project.name);
	const { sourced, unindexed } = sourcesOf(pyproject);

	const specs: Array<PackageSpec> = [];
	const warnings = dynamicWarnings(project?.dynamic ?? []);
	for (const [table, lines] of rootTablesOf(pyproject, options.includeDev)) {
		const read = specsOfTable(table, lines, self, unindexed);
		specs.push(...read.specs);
		warnings.push(...read.warnings);
	}

	return {
		kind: InputFileKind.Manifest,
		specs,
		warnings,
		required: requiredOf(project?.dependencies ?? [], sourced),
		...withSettings({ requiresPython: project?.["requires-python"] }),
	};
};

// The opening of a Python module: an import, or a call to `setup(`.
const PYTHON_CODE_RE = /^\s*(?:from\s+[\w.]+\s+import\b|import\s+[\w.]+\s*$|setup\s*\()/m;

/** Reads text as a requirements file, after refusing Python code by name. */
const fromText = (
	filePath: string,
	content: string,
	options: PypiInputFileOptions,
): InputFileResult<PypiEdgeMetadata> => {
	if (PYTHON_CODE_RE.test(content) || /\.py$/i.test(filePath)) {
		throw new InvalidInputFileError(
			filePath,
			"Python code, such as a setup.py, which packall will not run. Declare the " +
				"dependencies in pyproject.toml, or pin them with " +
				"`uv pip compile setup.py -o requirements.txt` and pass that.",
		);
	}
	const { requirements, constraints, warnings } = readRequirementsFile(
		filePath,
		content,
		options.included,
	);
	if (requirements.length === 0) {
		throw new InvalidInputFileError(filePath, "it names no requirement to bundle");
	}
	if (requirements.every(pinnedVersion)) {
		return fromPinnedRequirements(filePath, requirements, constraints, warnings);
	}
	const hashed = requirements.filter(({ hashes }) => hashes.length > 0).length;
	return {
		kind: InputFileKind.Manifest,
		specs: requirements.map(({ requirement, raw }) => specOf(requirement, raw)),
		warnings: [
			...warnings,
			...(hashed === 0
				? []
				: [
						`${hashed} of ${requirements.length} requirements list --hash, which is checked only when every requirement is pinned with == and --hash — not checked`,
					]),
		],
		lockable: false,
		...withSettings({ constraints: constraints.map(({ raw }) => raw) }),
	};
};

// One `==` clause naming one version, without a wildcard.
const PINNED_RE = /^==(?!=)([^,*]+)$/;

/** The version a line pins with `==` and `--hash`, or `undefined` for one that does not. */
const pinnedVersion = ({ requirement, hashes }: RequirementLine): string | undefined =>
	hashes.length === 0 ? undefined : PINNED_RE.exec(requirement.specifier)?.[1];

/** Refuses a pin that a constraint without a marker excludes. */
/**
 * Refuses a pin that lists no sha256 hash, the one an index publishes, or that
 * a constraint without a marker excludes, and warns of each constraint with a
 * marker that excludes a pin where the marker holds.
 */
const checkPins = (
	filePath: string,
	pins: ReadonlyArray<{ readonly line: RequirementLine; readonly version: string }>,
	constraints: ReadonlyArray<RequirementLine>,
): ReadonlyArray<string> =>
	pins.flatMap(({ line, version }) => {
		if (!line.hashes.some((hash) => hash.toLowerCase().startsWith("sha256:"))) {
			throw new InvalidInputFileError(
				filePath,
				`${line.raw} lists no sha256 --hash, the hash an index publishes, so its files cannot be checked`,
			);
		}
		const excluding = constraints.filter(({ requirement }) => {
			const specifier = parseSpecifier(requirement.specifier);
			return (
				requirement.name === line.requirement.name &&
				specifier !== undefined &&
				!satisfies(version, specifier)
			);
		});
		const unmarked = excluding.find(({ requirement }) => requirement.marker === undefined);
		if (unmarked !== undefined) {
			throw new InvalidInputFileError(
				filePath,
				`${line.raw} is pinned to a version the constraint ${unmarked.raw} excludes`,
			);
		}
		return excluding.map(
			({ raw }) =>
				`${line.raw} is pinned to a version ${raw} excludes where its marker holds, which a pin is not checked against`,
		);
	});

/**
 * A requirements file whose every requirement is pinned with `==` and
 * `--hash` is a lock with no edges: each line is a root, with its marker, and
 * its files are kept only where a hash of a line whose marker can hold
 * matches them. No lockfile pins it in turn. A line with no sha256 hash, or
 * a pin a constraint without a marker excludes, fails the read, and a
 * constraint with a marker that excludes a pin is a warning.
 */
const fromPinnedRequirements = (
	filePath: string,
	requirements: ReadonlyArray<RequirementLine>,
	constraints: ReadonlyArray<RequirementLine>,
	warnings: ReadonlyArray<string>,
): InputFileResult<PypiEdgeMetadata> => {
	const pins = requirements.flatMap((line) => {
		const version = pinnedVersion(line);
		return version === undefined ? [] : { line, version };
	});
	const excluded = checkPins(filePath, pins, constraints);
	const edges = pins.map(({ line: { requirement }, version }): LockedEdge<PypiEdgeMetadata> => ({
		name: requirement.name,
		version,
		requirement: version,
		optional: requirement.marker !== undefined,
		label: REQUIRES_LABEL,
		metadata: { extras: requirement.extras, marker: requirement.marker, url: undefined },
	}));
	const hashes = new Map<
		string,
		ReadonlyArray<{
			readonly marker: string | undefined;
			readonly hashes: ReadonlyArray<string>;
		}>
	>();
	for (const { line, version } of pins) {
		const key = formatPin(line.requirement.name, version);
		const pin = { marker: line.requirement.marker, hashes: line.hashes };
		hashes.set(key, [...(hashes.get(key) ?? []), pin]);
	}
	const lockfile: LockedTree<PypiEdgeMetadata> = {
		format: REQUIREMENTS_FORMAT,
		lockfileVersion: "--hash",
		path: filePath,
		packages: new Map(
			pins.map(({ line, version }) => [
				lockedKey(line.requirement.name, version),
				{ name: line.requirement.name, version, dependencies: [] },
			]),
		),
		roots: mergeEdges(edges),
		warnings: [...warnings, ...excluded],
		incomplete: [],
		refresh: "Compile it again with the tool that wrote it.",
	};
	return { ...fromLockfile(lockfile, { hashes }), lockable: false };
};
