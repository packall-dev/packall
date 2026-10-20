import * as Result from "effect/Result";

import type {
	EdgeTarget,
	ImportGuideSection,
	InvalidSpecError,
	Layout,
	LockfileName,
	PackageDist,
	PackageSpec,
	Selector,
} from "@packall/core";
import {
	Ecosystem,
	formatSelector,
	InvalidInputFileError,
	NoMatchingVersionsError,
	VersionNotFoundError,
} from "@packall/core";
import { importGuideSection } from "./import-guide.js";
import { normalizeName } from "./names.js";
import type { PypiPackument } from "./project-page.js";
import { parseSpec } from "./spec.js";

/** PyPI's keys in a file's entry in a bundle's manifest. */
export type PypiManifestEntry = {
	/** Each digest the index published for the file, by algorithm: `{ sha256: "…" }`. */
	readonly hashes: Readonly<Record<string, string>>;
};

// Release segments compare as numbers, so `2.10.0` follows `2.9.0`.
const collator = new Intl.Collator("en", { numeric: true });

/**
 * PyPI's rules for specs, versions and a bundle's files, for composing into a
 * router with `makeEcosystems`.
 *
 * It reads an exact pin, `requests==2.32.3`, and takes every file the index
 * lists for that version. It follows no dependencies and reads no input file.
 */
export class PypiEcosystem extends Ecosystem<undefined, undefined> {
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

	formatSpec(name: string, selector: Selector): string {
		return `${name}==${formatSelector(selector)}`;
	}

	/** Refuses every file: no Python input file is read yet. */
	readInputFile(filePath: string): Result.Result<never, InvalidInputFileError> {
		return Result.fail(
			new InvalidInputFileError(filePath, "Python input files are not supported yet"),
		);
	}

	/**
	 * The version an exact pin names, spelled as the index's file names spell
	 * it. Fails with `VersionNotFoundError` when no file holds that version.
	 */
	selectVersions(
		packument: PypiPackument,
		selector: Selector,
	): Result.Result<ReadonlyArray<string>, VersionNotFoundError | NoMatchingVersionsError> {
		const available = Object.keys(packument.versions).toSorted((a, b) =>
			this.compareVersions(a, b),
		);
		if (selector._tag !== "Exact") {
			return Result.fail(
				new NoMatchingVersionsError(packument.name, formatSelector(selector), available),
			);
		}
		return Object.hasOwn(packument.versions, selector.version)
			? Result.succeed([selector.version])
			: Result.fail(new VersionNotFoundError(packument.name, selector.version, available));
	}

	/** Orders versions by their numbers, segment by segment. */
	compareVersions(a: string, b: string): number {
		return collator.compare(a, b);
	}

	followsEdge(): boolean {
		return true;
	}

	edgeTarget(): EdgeTarget {
		return { _tag: "Unsupported", reason: "PyPI dependencies are not followed yet" };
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
