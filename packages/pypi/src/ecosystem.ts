import * as Pep440 from "@renovatebot/pep440";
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
	Selector,
	VersionSelection,
} from "@packall/core";
import {
	Ecosystem,
	formatSelector,
	InvalidInputFileError,
	NoMatchingVersionsError,
	VersionNotFoundError,
} from "@packall/core";
import { importGuideSection } from "./import-guide.js";
import type { PypiEdgeMetadata } from "./metadata/core-metadata.js";
import { requiresExtra } from "./metadata/requirement.js";
import { normalizeName } from "./names.js";
import type { PypiManifest, PypiPackageMetadata, PypiPackument } from "./project-page.js";
import { parseSpec } from "./spec.js";

/** PyPI's keys in a file's entry in a bundle's manifest. */
export type PypiManifestEntry = {
	/** Each digest the index published for the file, by algorithm: `{ sha256: "…" }`. */
	readonly hashes: Readonly<Record<string, string>>;
};

// Release segments compare as numbers, so `2.10.0` follows `2.9.0`.
const collator = new Intl.Collator("en", { numeric: true });

const isWheel = (dist: PackageDist): boolean => dist.filename.toLowerCase().endsWith(".whl");

/** A specifier that pins one version, `==1.2.0` or `===1.2.0`, which PEP 592 lets take a yanked one. */
const PIN_RE = /^\s*===?\s*[^\s*,;]+\s*$/;

/** One clause of a specifier set: its operator, and the version it names. */
const CLAUSE_RE = /^\s*(~=|===|==|!=|<=|>=|<|>)\s*(.*?)(?:\.\*)?\s*$/;

/**
 * Whether a specifier set names a prerelease in a clause other than `!=`,
 * which under PEP 440 admits prereleases to the whole set.
 */
const namesPrerelease = (range: string): boolean =>
	range.split(",").some((clause) => {
		const [, operator, version = ""] = CLAUSE_RE.exec(clause) ?? [];
		return (
			operator !== undefined &&
			operator !== "!=" &&
			Pep440.explain(version)?.is_prerelease === true
		);
	});

/**
 * The versions of `candidates` that satisfy `range`, counting prereleases
 * where `admitted`, or where no final release satisfies it.
 */
const satisfying = (
	candidates: ReadonlyArray<string>,
	range: string,
	admitted: boolean,
): ReadonlyArray<string> => {
	if (!Pep440.validRange(range)) return [];
	// The library reads a prerelease named in one clause, even an excluded
	// one, as admitting them to that clause alone, so admission for the whole
	// set is decided here.
	const filtered = (prereleases: boolean) =>
		Pep440.filter([...candidates], range, { prereleases });
	const finals = admitted ? [] : filtered(false);
	return finals.length > 0 ? finals : filtered(true);
};

/**
 * PyPI's rules for specs, versions, dependencies and a bundle's files, for
 * composing into a router with `makeEcosystems`.
 *
 * A spec is an exact pin, `requests==2.32.3`, and takes every file the index
 * lists for that version. A dependency's PEP 440 specifier takes its newest
 * release that is not yanked, and a prerelease only where PEP 440 admits one.
 * A dependency asked for only with an extra is not followed, since no spec
 * asks for an extra. Any other environment marker is not evaluated: its
 * dependency is followed, and the run carries on without it when it cannot be
 * resolved. It reads no input file.
 */
export class PypiEcosystem extends Ecosystem<PypiEdgeMetadata, PypiPackageMetadata> {
	/** PyPI's id, for code that names the ecosystem without building one. */
	static readonly id = "pypi";

	readonly id = PypiEcosystem.id;

	readonly lockfiles: ReadonlyArray<LockfileName> = [];

	parseSpec(text: string): Result.Result<PackageSpec, InvalidSpecError> {
		return parseSpec(text);
	}

	formatPackage(name: string, version: string): string {
		return `${name}==${version}`;
	}

	/** An exact pin as `requests==2.32.3`, and a specifier after the name: `idna<4,>=2.5`. */
	formatSpec(name: string, selector: Selector): string {
		switch (selector._tag) {
			case "Exact":
				return `${name}==${selector.version}`;
			case "Range":
				return `${name}${selector.range}`;
			case "Tag":
				return name;
		}
	}

	/** Refuses every file: no Python input file is read yet. */
	readInputFile(filePath: string): Result.Result<never, InvalidInputFileError> {
		return Result.fail(
			new InvalidInputFileError(filePath, "Python input files are not supported yet"),
		);
	}

	/**
	 * The version an exact pin names, spelled as the index's file names spell
	 * it, yanked or not. For a PEP 440 specifier, the newest version it admits
	 * that is valid PEP 440 and not yanked, unless the specifier is one `==` or
	 * `===` without a wildcard, which may take a yanked version as an exact pin
	 * does. A prerelease counts when `selection` admits them, when the
	 * specifier names one, or when no final release satisfies it. With
	 * `selection.all`, every such version, newest first.
	 *
	 * Fails with `VersionNotFoundError` when no file holds a pinned version,
	 * and with `NoMatchingVersionsError` when no version satisfies a
	 * specifier.
	 */
	selectVersions(
		packument: PypiPackument,
		selector: Selector,
		selection: VersionSelection,
	): Result.Result<ReadonlyArray<string>, VersionNotFoundError | NoMatchingVersionsError> {
		const available = Object.keys(packument.versions).toSorted((a, b) =>
			this.compareVersions(a, b),
		);
		if (selector._tag === "Exact") {
			return Object.hasOwn(packument.versions, selector.version)
				? Result.succeed([selector.version])
				: Result.fail(
						new VersionNotFoundError(packument.name, selector.version, available),
					);
		}

		const range = selector._tag === "Range" ? selector.range : "";
		const pinned = PIN_RE.test(range);
		const candidates = Object.entries(packument.versions).flatMap(([version, manifest]) =>
			Pep440.valid(version) === null || (manifest.metadata.yanked && !pinned) ? [] : version,
		);
		const matches = satisfying(
			candidates,
			range,
			selection.includePrerelease || namesPrerelease(range),
		).toSorted(Pep440.rcompare);
		const selected = selection.all
			? matches.slice(0, selection.maxVersions)
			: matches.slice(0, 1);
		return selected.length > 0
			? Result.succeed(selected)
			: Result.fail(
					new NoMatchingVersionsError(
						packument.name,
						formatSelector(selector),
						available,
					),
				);
	}

	/** Orders versions by their numbers, segment by segment. */
	compareVersions(a: string, b: string): number {
		return collator.compare(a, b);
	}

	/** Wheels first, in the page's order, then the rest. A wheel's metadata is the cheapest to read. */
	metadataFiles(manifest: PypiManifest): ReadonlyArray<PackageDist> {
		return [
			...manifest.dists.filter(isWheel),
			...manifest.dists.filter((dist) => !isWheel(dist)),
		];
	}

	/** Every dependency but one asked for only with an extra. */
	followsEdge(edge: Edge<PypiEdgeMetadata>): boolean {
		return !requiresExtra(edge.metadata.marker);
	}

	/** The project and its specifier. A direct reference, or a specifier PEP 440 cannot read, has none. */
	edgeTarget(edge: Edge<PypiEdgeMetadata>): EdgeTarget {
		if (edge.metadata.url !== undefined) {
			return { _tag: "Unsupported", reason: "a direct reference" };
		}
		if (!Pep440.validRange(edge.requirement)) {
			return { _tag: "Unsupported", reason: "not a PEP 440 version specifier" };
		}
		return {
			_tag: "Registry",
			name: edge.name,
			selector: { _tag: "Range", range: edge.requirement },
		};
	}

	includes(): boolean {
		return true;
	}

	platformsOf(): ReadonlyArray<string> {
		return [];
	}

	manifestOptions(): Readonly<Record<string, never>> {
		return {};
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
