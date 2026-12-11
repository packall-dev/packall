/**
 * In-memory ecosystems for tests.
 *
 * Core reaches every rule of an ecosystem through the ones it is given, so its
 * tests bring their own: a `name[features]@selector` grammar with dotted numeric
 * versions, `^` and `~` ranges, an input file that is a list of those specs,
 * and a tree that keeps each package's files in a directory named for it.
 */
import * as Result from "effect/Result";

import type {
	BuiltFile,
	EdgeTarget,
	EnvironmentClosure,
	ImportGuideSection,
	IndexFile,
	InputFileOptions,
	InputFileResult,
	LeftOutEnvironment,
	VersionSelection,
} from "../src/ecosystem/ecosystem.js";
import { Ecosystem } from "../src/ecosystem/ecosystem.js";
import type { Ecosystems } from "../src/ecosystem/ecosystems.js";
import { makeEcosystems, parseSpec as parseRouted } from "../src/ecosystem/ecosystems.js";
import { InputFileKind } from "../src/enums/input-file-kind.js";
import type { Layout } from "../src/enums/layout.js";
import {
	InvalidSpecError,
	NoMatchingVersionsError,
	UnrecognizedInputFileError,
	VersionNotFoundError,
} from "../src/errors.js";
import type { Edge, PackageDist, PackageManifest, Packument } from "../src/registry.js";
import type { PackageSpec, Selector } from "../src/spec.js";
import { formatSelector } from "../src/spec.js";

/**
 * What a fake package carries: the platforms it is published for, the
 * environments it installs in, when it names any, and those it does not suit
 * though it installs there.
 */
export type FakeMetadata = {
	readonly platforms?: ReadonlyArray<string> | undefined;
	readonly environments?: ReadonlyArray<string> | undefined;
	readonly unsuited?: ReadonlyArray<string> | undefined;
};

type FakeManifest = PackageManifest<undefined, FakeMetadata>;

const EXACT_RE = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
const RANGE_RE = /^(\*|[\^~]\d+(\.\d+){0,2}|!\d+\.\d+\.\d+)$/;

const selectorOf = (text: string): Selector => {
	if (text.length === 0) return { _tag: "Tag", tag: "latest" };
	if (EXACT_RE.test(text)) return { _tag: "Exact", version: text };
	if (RANGE_RE.test(text)) return { _tag: "Range", range: text };
	return { _tag: "Tag", tag: text };
};

/** ` if <environment>` after a spec, its condition. */
const CONDITION_RE = /^(.*?) if (\S+)$/;

/** `[a,b]` after a name, as features, or none. */
const FEATURES_RE = /^([^[]*)\[([^\]]*)\]$/;

/** A requirement `<prefix><value>@<selector>`, split, or `undefined` when it has another prefix. */
const prefixed = (
	requirement: string,
	prefix: string,
): { readonly value: string; readonly selector: Selector } | undefined => {
	if (!requirement.startsWith(prefix)) return undefined;
	const at = requirement.lastIndexOf("@");
	return {
		value: requirement.slice(prefix.length, at),
		selector: selectorOf(requirement.slice(at + 1)),
	};
};

const numbersOf = (version: string): ReadonlyArray<number> =>
	(version.split("-")[0] ?? "").split(".").map(Number);

/** Orders dotted numeric versions, a prerelease before the release it leads to. */
const compare = (a: string, b: string): number => {
	const [left, right] = [numbersOf(a), numbersOf(b)];
	for (let index = 0; index < 3; index++) {
		const difference = (left[index] ?? 0) - (right[index] ?? 0);
		if (difference !== 0) return difference;
	}
	return Number(b.includes("-")) - Number(a.includes("-"));
};

/**
 * `*` takes any version; `^1.2` and `~1.2` take one at or above it in the same
 * major or minor; `!1.2.0` takes any but that one.
 */
const satisfies = (version: string, range: string): boolean => {
	if (range === "*") return true;
	if (range.startsWith("!")) return version !== range.slice(1);
	const floor = numbersOf(range.slice(1));
	const held = range.startsWith("^") ? 1 : 2;
	const numbers = numbersOf(version);
	return (
		floor.slice(0, held).every((part, index) => numbers[index] === part) &&
		compare(version, range.slice(1)) >= 0
	);
};

/** One call to `FakeEcosystem.readInputFile`. */
type FileRead = {
	readonly filePath: string;
	readonly content: string;
	readonly options: InputFileOptions;
};

/** How a fake ecosystem answers for its edges and packages. */
export type FakeEcosystemOptions = {
	/** Labels of the edges the run does not follow. */
	readonly skip?: ReadonlyArray<string>;
	/** The platforms an optional edge is kept for. Absent keeps every one. */
	readonly platforms?: ReadonlyArray<string>;
	/** Order versions backwards, so the oldest is the best match and sorts last. */
	readonly oldestFirst?: boolean;
	/** Writes an `index.txt` at the root of its tree, naming each package it holds. */
	readonly indexed?: boolean;
	/** What a printed package puts between its name and version, `@` when absent. */
	readonly separator?: string;
	/** Labels of the edges whose failure to resolve is warned about, beside `optional` ones. */
	readonly lenient?: ReadonlyArray<string>;
	/** The environments a bundle installs into. Absent, the one an ecosystem has by default. */
	readonly environments?: ReadonlyArray<string>;
	/** Whether an installation holds one version of each package. */
	readonly oneVersion?: boolean;
};

/**
 * An ecosystem with this id and a `name@selector` grammar, which records what
 * it was handed.
 *
 * A requirement written `alias:<name>@<selector>` points at the package named
 * there. `only:<feature>@<selector>` is followed only from a package asked for
 * with that feature, and `with:<features>@<selector>` asks for the features
 * named, comma-separated. `in:<environment>@<selector>` is followed only in
 * that environment, and `maybe:<environment>@<selector>` everywhere, required
 * only in that one. Any other requirement holding a `:` is one no registry
 * serves.
 */
export class FakeEcosystem extends Ecosystem<undefined, FakeMetadata> {
	readonly seen: Array<string> = [];
	readonly files: Array<FileRead> = [];
	/** The name of every edge this ecosystem was asked about, once each. */
	readonly edges = new Set<string>();
	/** The name of the package in each call to `includes`, in order. */
	readonly judged: Array<string> = [];
	/** The name of the package in each call to `selectVersions`, in order. */
	readonly selected: Array<string> = [];
	/** The `maxVersions` each call to `selectVersions` was handed, in order. */
	readonly limits: Array<number | undefined> = [];
	readonly lockfiles = [{ name: "fake.lock", format: "fake" }];
	/** The environment in each call to `followsEdge`, in order. */
	readonly followedIn: Array<string | undefined> = [];
	override readonly installsOneVersion: boolean;

	constructor(
		readonly id: string,
		private readonly options: FakeEcosystemOptions = {},
	) {
		super();
		this.installsOneVersion = options.oneVersion === true;
	}

	override environments(): ReadonlyArray<string | undefined> {
		return this.options.environments ?? super.environments();
	}

	parseSpec(text: string): Result.Result<PackageSpec, InvalidSpecError> {
		this.seen.push(text);
		const [, asked = text, condition] = CONDITION_RE.exec(text) ?? [];
		const input = asked.trim();
		if (input.length === 0) return Result.fail(new InvalidSpecError(text, "spec is empty"));

		const at = input.lastIndexOf("@");
		const named = at > 0 ? input.slice(0, at) : input;
		const [, name = named, features] = FEATURES_RE.exec(named) ?? [];
		if (/[:\s]/.test(name)) {
			return Result.fail(new InvalidSpecError(text, "name is not a package name"));
		}

		return Result.succeed({
			name,
			selector: selectorOf(at > 0 ? input.slice(at + 1) : ""),
			...(features === undefined ? {} : { features: features.split(",") }),
			...(condition === undefined ? {} : { condition }),
			raw: text,
		});
	}

	/** A spec written `<spec> if <environment>` applies in that environment alone. */
	override conditionHolds(condition: string, environment: string | undefined): boolean {
		return condition === environment;
	}

	formatPackage(name: string, version: string): string {
		return `${name}${this.options.separator ?? "@"}${version}`;
	}

	formatSpec(
		name: string,
		selector: Selector,
		features: ReadonlyArray<string>,
		condition: string | undefined,
	): string {
		const asked = features.length === 0 ? name : `${name}[${features.join(",")}]`;
		const when = condition === undefined ? "" : ` if ${condition}`;
		return `${asked}${this.options.separator ?? "@"}${formatSelector(selector)}${when}`;
	}

	/** Reads a manifest with one spec on each line, and refuses any other content. */
	readInputFile(
		filePath: string,
		content: string,
		options: InputFileOptions,
	): Result.Result<InputFileResult<undefined>, UnrecognizedInputFileError> {
		this.files.push({ filePath, content, options });

		const specs: Array<PackageSpec> = [];
		for (const line of content.split("\n")) {
			const parsed = this.parseSpec(line);
			if (Result.isFailure(parsed))
				return Result.fail(new UnrecognizedInputFileError(filePath));
			specs.push(parsed.success);
		}

		return Result.succeed({ kind: InputFileKind.Manifest, specs, warnings: [] });
	}

	selectVersions(
		packument: Packument<undefined, FakeMetadata>,
		selector: Selector,
		selection: VersionSelection,
	): Result.Result<ReadonlyArray<string>, VersionNotFoundError | NoMatchingVersionsError> {
		this.selected.push(packument.name);
		this.limits.push(selection.maxVersions);
		const available = Object.keys(packument.versions).toSorted((a, b) =>
			this.compareVersions(a, b),
		);

		if (selector._tag === "Exact") {
			return available.includes(selector.version)
				? Result.succeed([selector.version])
				: Result.fail(
						new VersionNotFoundError(packument.name, selector.version, available),
					);
		}

		if (selector._tag === "Tag") {
			const version = packument.distTags[selector.tag];
			return version !== undefined && available.includes(version)
				? Result.succeed([version])
				: Result.fail(new NoMatchingVersionsError(packument.name, selector.tag, available));
		}

		const { environment } = selection;
		const installs = (version: string) => {
			const only = packument.versions[version]?.metadata.environments;
			return environment === undefined || only === undefined || only.includes(environment);
		};
		const satisfying = available
			.filter(
				(version) =>
					(selection.includePrerelease || !version.includes("-")) &&
					satisfies(version, selector.range) &&
					installs(version),
			)
			.toReversed();
		if (satisfying.length === 0) {
			return Result.fail(
				new NoMatchingVersionsError(
					packument.name,
					selector.range,
					available,
					undefined,
					environment,
				),
			);
		}

		return Result.succeed(
			selection.all ? satisfying.slice(0, selection.maxVersions) : satisfying.slice(0, 1),
		);
	}

	compareVersions(a: string, b: string): number {
		return this.options.oldestFirst === true ? compare(b, a) : compare(a, b);
	}

	/** A file named for `environment`, `lib-1.0.0.legacy.tgz`, before the others. */
	metadataFiles(
		manifest: FakeManifest,
		environment: string | undefined,
	): ReadonlyArray<PackageDist> {
		const named = (dist: PackageDist) =>
			environment !== undefined && dist.filename.includes(`.${environment}.`);
		return [...manifest.dists.filter(named), ...manifest.dists.filter((dist) => !named(dist))];
	}

	/** Leaves out each environment one of a root's packages does not suit there. */
	override settleEnvironments(
		closures: ReadonlyArray<EnvironmentClosure<undefined, FakeMetadata>>,
	): ReadonlyArray<LeftOutEnvironment> {
		return closures.flatMap(({ environment, manifests }) => {
			const unsuited = manifests.find(
				(manifest) =>
					environment !== undefined &&
					manifest.metadata.unsuited?.includes(environment) === true,
			);
			return environment === undefined || unsuited === undefined
				? []
				: {
						environment,
						reason: `${this.formatPackage(unsuited.name, unsuited.version)} does not suit ${environment}`,
					};
		});
	}

	/**
	 * A file named for one of the ecosystem's environments, `lib-1.0.0.legacy.tgz`,
	 * only where the version was resolved in that one, any other file always,
	 * and a file named `.refused.` never.
	 */
	override bundledFiles(
		manifest: FakeManifest,
		environments: ReadonlyArray<string | undefined>,
	): ReadonlyArray<PackageDist> {
		const known = this.options.environments ?? [];
		return manifest.dists.filter((dist) => {
			const named = known.find((environment) => dist.filename.includes(`.${environment}.`));
			return (
				!dist.filename.includes(".refused.") &&
				(named === undefined || environments.includes(named))
			);
		});
	}

	/** Says a version with a file named `.missing.` is short of its environments. */
	override filesMissing(manifest: FakeManifest): string | undefined {
		return manifest.dists.some((dist) => dist.filename.includes(".missing."))
			? "a file is missing"
			: undefined;
	}

	/** Each kept file named `.built.`, built in each named environment. */
	override builtFiles(
		manifest: FakeManifest,
		environments: ReadonlyArray<string | undefined>,
	): ReadonlyArray<BuiltFile> {
		return manifest.dists.flatMap((dist) =>
			dist.filename.includes(".built.")
				? {
						dist,
						environments: environments.flatMap((environment) => environment ?? []),
					}
				: [],
		);
	}

	/** Refuses a version whose every file is named `.refused.`. */
	override filesRefused(manifest: FakeManifest): string | undefined {
		return manifest.dists.length > 0 &&
			manifest.dists.every((dist) => dist.filename.includes(".refused."))
			? "its files are refused"
			: undefined;
	}

	followsEdge(
		edge: Edge<undefined>,
		features: ReadonlyArray<string>,
		environment: string | undefined,
	): boolean {
		this.edges.add(edge.name);
		this.followedIn.push(environment);
		const gate = prefixed(edge.requirement, "only:");
		if (gate !== undefined && !features.includes(gate.value)) return false;
		const place = prefixed(edge.requirement, "in:");
		// For no one environment, as a lockfile is followed, it holds in any of them.
		if (place !== undefined && environment !== undefined && place.value !== environment)
			return false;
		return this.options.skip?.includes(edge.label) !== true;
	}

	override requiresEdge(
		edge: Edge<undefined>,
		features: ReadonlyArray<string>,
		environment: string | undefined,
	): boolean {
		const somewhere = prefixed(edge.requirement, "maybe:");
		return (
			super.requiresEdge(edge, features, environment) &&
			(somewhere === undefined || somewhere.value === environment) &&
			this.options.lenient?.includes(edge.label) !== true
		);
	}

	edgeTarget(edge: Edge<undefined>): EdgeTarget {
		this.edges.add(edge.name);
		const { requirement } = edge;

		if (requirement.startsWith("alias:")) {
			const at = requirement.lastIndexOf("@");
			return {
				_tag: "Registry",
				name: requirement.slice("alias:".length, at),
				selector: selectorOf(requirement.slice(at + 1)),
			};
		}
		const gate =
			prefixed(requirement, "only:") ??
			prefixed(requirement, "in:") ??
			prefixed(requirement, "maybe:");
		if (gate !== undefined)
			return { _tag: "Registry", name: edge.name, selector: gate.selector };
		const asking = prefixed(requirement, "with:");
		if (asking !== undefined) {
			return {
				_tag: "Registry",
				name: edge.name,
				selector: asking.selector,
				features: asking.value.split(","),
			};
		}
		if (requirement.includes(":")) {
			return { _tag: "Unsupported", reason: "no registry serves it" };
		}

		return { _tag: "Registry", name: edge.name, selector: selectorOf(requirement) };
	}

	/** An optional edge keeps a package published for one of the run's platforms, or for none. */
	includes(edge: Edge<undefined>, manifest: FakeManifest): boolean {
		this.edges.add(edge.name);
		this.judged.push(manifest.name);

		const wanted = this.options.platforms;
		const published = this.platformsOf(manifest);
		if (!edge.optional || wanted === undefined || published.length === 0) return true;
		return published.some((platform) => wanted.includes(platform));
	}

	platformsOf(manifest: FakeManifest): ReadonlyArray<string> {
		return manifest.metadata.platforms ?? [];
	}

	/** The unpacked size the packument gives, taken as the most the file can be. */
	override sizeBound(dist: PackageDist): number | undefined {
		return dist.unpackedSize;
	}

	/** Narrowing leaves out a package along an optional edge, as `includes` does. */
	override narrowsAlong(edge: Edge<undefined>): boolean {
		return edge.optional;
	}

	/** A file stays wherever its version does. */
	override staysOffPlatform(): boolean {
		return true;
	}

	/** The labels it skips, and the environments its roots are bundled for where it has any. */
	manifestOptions(
		environments: ReadonlyArray<string | undefined>,
	): Readonly<Record<string, unknown>> {
		const named = environments.flatMap((environment) => environment ?? []);
		return {
			[`${this.id}Skips`]: this.options.skip ?? [],
			...(named.length === 0 ? {} : { [`${this.id}Environments`]: named }),
		};
	}

	/** A directory for each package, named for it: `app/app-1.0.0.tgz`. */
	treePath(name: string, dist: PackageDist): string {
		return `${name}/${dist.filename}`;
	}

	/** `index.txt`, naming each package a line, when `indexed`. */
	override indexFiles(manifests: ReadonlyArray<FakeManifest>): ReadonlyArray<IndexFile> {
		if (this.options.indexed !== true) return [];
		const lines = manifests.map((manifest) =>
			this.formatPackage(manifest.name, manifest.version),
		);
		return [{ path: "index.txt", contents: `${lines.join("\n")}\n` }];
	}

	/** The file-safe name under the extension the registry served the file with. */
	flatFileName(name: string, version: string, dist: PackageDist): string {
		return `${this.fileSafeName(name, version)}${dist.filename.slice(dist.filename.lastIndexOf("."))}`;
	}

	/** Every `/` in the name becomes `-`, so `@a/b-c` and `@a-b/c` share one. */
	fileSafeName(name: string, version: string): string {
		return `${name.replaceAll("/", "-")}@${version}`;
	}

	importGuide(layout: Layout, packageCount: number, directory?: string): ImportGuideSection {
		return {
			contents: `${packageCount} ${this.id} package(s), laid out as ${layout}.`,
			instructions: `## Importing from ${this.id}\n\nCopy ./${directory ?? "."} across.`,
		};
	}

	/** The file's checksums, each written `<algorithm>:<digest>`. */
	manifestEntry(dist: PackageDist): Readonly<Record<string, unknown>> {
		return {
			[`${this.id}Checksums`]: dist.hashes.map((hash) => `${hash.algorithm}:${hash.digest}`),
		};
	}
}

/** A run whose only ecosystem is a fake one. */
export const fakeEcosystems: Ecosystems = makeEcosystems(new FakeEcosystem("fake"));

/** A run whose only ecosystem is a fake one with these options. */
export const fakeEcosystemsWith = (options: FakeEcosystemOptions): Ecosystems =>
	makeEcosystems(new FakeEcosystem("fake", options));

/** Parses a spec for the engine tests, which only ever give valid ones. */
export const parseSpec = (raw: string): PackageSpec =>
	Result.getOrThrow(parseRouted(raw, fakeEcosystems));
