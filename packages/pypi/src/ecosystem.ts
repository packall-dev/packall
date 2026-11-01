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
import {
	compareVersions,
	isPrerelease,
	parseSpecifier,
	pinsOneVersion,
	selectMatching,
	versionIdentity,
} from "./versions.js";

/** PyPI's keys in a file's entry in a bundle's manifest. */
export type PypiManifestEntry = {
	/** Each digest the index published for the file, by algorithm: `{ sha256: "…" }`. */
	readonly hashes: Readonly<Record<string, string>>;
};

const isWheel = (dist: PackageDist): boolean => dist.filename.toLowerCase().endsWith(".whl");

/** The versions a page lists that are not yanked. */
const notYanked = (packument: PypiPackument): ReadonlyArray<string> =>
	Object.entries(packument.versions).flatMap(([version, manifest]) =>
		manifest.metadata.yanked ? [] : version,
	);

/**
 * The version an exact pin takes: its own key or another spelling of it, yanked
 * or not, or else the newest PEP 440 calls equal, yanked only if all of them are.
 */
const pinnedVersion = (packument: PypiPackument, version: string): string | undefined => {
	// The walk asks for a version by the key selection returned, so a key wins.
	if (Object.hasOwn(packument.versions, version)) return version;
	const listed = Object.keys(packument.versions);
	const identity = versionIdentity(version);
	const spelled = listed.find((key) => versionIdentity(key) === identity);
	if (spelled !== undefined) return spelled;
	const pin = parseSpecifier(`==${version}`);
	if (pin === undefined) return undefined;
	return (
		selectMatching(notYanked(packument), pin, true)[0] ?? selectMatching(listed, pin, true)[0]
	);
};

/** The versions a specifier or a bare name selects, newest first. */
const selectSpecified = (
	packument: PypiPackument,
	selector: Exclude<Selector, { readonly _tag: "Exact" }>,
	selection: VersionSelection,
): ReadonlyArray<string> => {
	const specifier = parseSpecifier(selector._tag === "Range" ? selector.range : "");
	if (specifier === undefined) return [];
	const heldBack = selector._tag === "Tag" && !selection.includePrerelease;
	const candidates = notYanked(packument).filter(
		(version) => !heldBack || !isPrerelease(version),
	);
	const unyanked = selectMatching(candidates, specifier, selection.includePrerelease);
	const matches =
		unyanked.length === 0 && pinsOneVersion(specifier)
			? selectMatching(
					Object.keys(packument.versions),
					specifier,
					selection.includePrerelease,
				)
			: unyanked;
	return selection.all && selector._tag === "Range"
		? matches.slice(0, selection.maxVersions)
		: matches.slice(0, 1);
};

/**
 * PyPI's rules for specs, versions, dependencies and a bundle's files, for
 * composing into a router with `makeEcosystems`.
 *
 * A spec is a project's name, with or without a PEP 440 specifier, and takes
 * every file the index lists for the version it selects. A specifier takes its
 * newest release that is not yanked, and a prerelease only where PEP 440 admits
 * one.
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

	/** An exact pin as `requests==2.32.3`, a specifier after the name, `idna<4,>=2.5`, and a bare name alone. */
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
	 * The version an exact pin names, yanked or not, in any spelling, so `==1.0`
	 * takes `1.0.0`, or else the newest PEP 440 calls equal to it, so `==1.0`
	 * takes `1.0+cpu`. For a PEP 440 specifier, the newest version it admits that
	 * is not yanked. One `==` or `===` without a wildcard takes a yanked version
	 * when no other satisfies it. A prerelease counts when `selection` admits them, when the specifier names
	 * one, or when no final release satisfies it. With `selection.all`, every
	 * such version, newest first. A bare name takes the newest final release
	 * that is not yanked, or a prerelease when `selection` admits them, and
	 * never expands.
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
		const available = Object.keys(packument.versions).toSorted(compareVersions);
		if (selector._tag === "Exact") {
			const exact = pinnedVersion(packument, selector.version);
			return exact === undefined
				? Result.fail(new VersionNotFoundError(packument.name, selector.version, available))
				: Result.succeed([exact]);
		}

		const selected = selectSpecified(packument, selector, selection);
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

	/** Every dependency but one asked for only with an extra. */
	followsEdge(edge: Edge<PypiEdgeMetadata>): boolean {
		return !requiresExtra(edge.metadata.marker);
	}

	/** The project and its specifier. A direct reference, or a specifier PEP 440 cannot read, has none. */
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
