import * as Option from "effect/Option";

import type { DistHash, PackageDist, PackageManifest, Packument } from "@packall/core";
import { HashEncoding } from "@packall/core";
import { versionOfFile } from "./files.js";
import type { PypiEdgeMetadata } from "./metadata/core-metadata.js";
import { normalizeName } from "./names.js";
import { decodeProjectFile, decodeProjectPage } from "./schemas/project-page.js";
import { normalizeVersion, versionIdentity } from "./versions.js";

/** What PyPI keeps on a version. */
export type PypiPackageMetadata = {
	/** Whether every file of the version is yanked, so only a pin of that version selects it (PEP 592). */
	readonly yanked: boolean;
	/** Each spelling the version's file names use, which `===` compares against. */
	readonly spellings: ReadonlyArray<string>;
	/**
	 * The `requires-python` of each of its files, by the file's URL, and the
	 * empty string for a file the page gives none. A file installs on an
	 * interpreter only when its own admits it.
	 */
	readonly requiresPython: Readonly<Record<string, string>>;
};

/**
 * A version of a PyPI project. A page lists no dependencies, so its edges are
 * empty until one of its files is read.
 */
export type PypiManifest = PackageManifest<PypiEdgeMetadata, PypiPackageMetadata>;

/** A PyPI project, as its Simple API page lists it. */
export type PypiPackument = Packument<PypiEdgeMetadata, PypiPackageMetadata>;

/** Why a project page could not be read. */
export type ProjectPageProblem =
	/** The body is not a PEP 691 page. */
	| { readonly _tag: "Malformed" }
	/** The page is written in a major version of the API this reader does not know. */
	| { readonly _tag: "UnsupportedVersion"; readonly version: string };

/** One file a page lists, as the packument keeps it. */
type ListedFile = {
	readonly version: string;
	/** The version as the file's name spells it. */
	readonly spelling: string;
	readonly dist: PackageDist;
	readonly yanked: boolean;
	/** The digests of the PEP 658 sidecar the page reports for it, or `undefined` for none. */
	readonly sidecar: ReadonlyArray<DistHash> | undefined;
	/** The file's length in bytes, as the page gives it, or `undefined` where it gives none. */
	readonly size: number | undefined;
	/** The interpreters the file installs on, as the page gives them, or empty where it gives none. */
	readonly requiresPython: string;
};

/** A file's digests, as a page lists them: each a hex digest, by algorithm. */
const hashesOf = (hashes: Readonly<Record<string, string>>): ReadonlyArray<DistHash> =>
	Object.entries(hashes).map(([algorithm, digest]) => ({
		algorithm: algorithm.toLowerCase(),
		digest,
		encoding: HashEncoding.Hex,
	}));

/** The digests a `core-metadata` value gives its sidecar, or `undefined` where it reports none. */
const sidecarHashes = (
	sidecar: boolean | Readonly<Record<string, string>> | undefined,
): ReadonlyArray<DistHash> | undefined =>
	sidecar === undefined || sidecar === false
		? undefined
		: hashesOf(sidecar === true ? {} : sidecar);

/** One file entry of `project`'s page, or `undefined` for one left out. */
const readFile = (raw: unknown, project: string, pageUrl: string): ListedFile | undefined => {
	const file = decodeProjectFile(raw);
	if (Option.isNone(file)) return undefined;
	const { filename, url, hashes = {}, yanked, size, ...rest } = file.value;
	const requiresPython = rest["requires-python"]?.trim() ?? "";
	const sidecar = rest["core-metadata"] ?? rest["dist-info-metadata"];
	// The name becomes a path under the bundle, so it may name a file only.
	if (/[/\\]/.test(filename)) return undefined;
	const version = versionOfFile(project, filename);
	if (version === undefined || !URL.canParse(url, pageUrl)) return undefined;

	return {
		version: normalizeVersion(version),
		spelling: version,
		yanked: yanked !== undefined && yanked !== false,
		sidecar: sidecarHashes(sidecar),
		size,
		requiresPython,
		dist: {
			tarball: new URL(url, pageUrl).href,
			filename,
			hashes: hashesOf(hashes),
			...(size === undefined ? {} : { size }),
		},
	};
};

/** A page's files as one manifest per version, each spelling of a version under the first listed. */
const manifestsOf = (
	name: string,
	files: ReadonlyArray<ListedFile>,
): Record<string, PypiManifest> => {
	const groups = new Map<string, Array<ListedFile>>();
	for (const file of files) {
		const identity = versionIdentity(file.version);
		const group = groups.get(identity);
		if (group === undefined) groups.set(identity, [file]);
		else group.push(file);
	}

	// `fromEntries` makes each an own key, where assigning `__proto__` would set the prototype.
	return Object.fromEntries(
		[...groups.values()].flatMap((group) => {
			const [first, ...rest] = group.map((file) => file.dist);
			const version = group[0]?.version;
			if (first === undefined || version === undefined) return [];
			const manifest: PypiManifest = {
				name,
				version,
				edges: [],
				metadata: {
					yanked: group.every((file) => file.yanked),
					spellings: [...new Set(group.map((file) => file.spelling))],
					requiresPython: Object.fromEntries(
						group.map((file) => [file.dist.tarball, file.requiresPython]),
					),
				},
				dists: [first, ...rest],
			};
			return [[version, manifest] as const];
		}),
	);
};

/** A project page, read. */
export type ProjectPage = {
	readonly _tag: "Read";
	readonly packument: PypiPackument;
	/**
	 * The files the page reports a PEP 658 sidecar for, by URL, each with the
	 * sidecar's digests: none where the page reports one without them.
	 */
	readonly sidecars: ReadonlyMap<string, ReadonlyArray<DistHash>>;
	/** The length in bytes of each file whose `size` the page gives, by URL. */
	readonly sizes: ReadonlyMap<string, number>;
};

/**
 * Reads a PEP 691 JSON project page into a `Packument`.
 *
 * Each file is grouped under the version its file name holds, and becomes one
 * dist of that version in the order the page lists them. Spellings PEP 440 calls
 * equal are one version, under the normal form of the first one listed, so
 * `foo-1.0-RC1.tar.gz` and `foo-1.0rc1-py3-none-any.whl` are both `1.0rc1`. A
 * name PEP 440 cannot read is a version of its own, as spelled. A relative `url` is read against `pageUrl`, the URL that served the
 * page. A file whose name is neither a wheel nor an sdist is left out, and so
 * is one whose name holds a path separator, and an entry missing its name or a
 * URL that can be read. Each of a file's hashes is read as a hex digest, which
 * its download is verified against, and its `size`, where the page gives one,
 * is its dist's.
 *
 * The project's name is the page's own, normalized, and a version is listed
 * only when it has a file. A version is yanked when every one of its files is.
 * The page carries no dependencies. A version keeps the `requires-python`
 * each of its files gives, by the file's URL. `sidecars` holds the URL of
 * each file whose `core-metadata`, or `dist-info-metadata`, reports one, with
 * the digests it gives, each read as a hex digest, and `sizes` the length of
 * each file whose `size` the page gives.
 */
export const parseProjectPage = (
	body: unknown,
	pageUrl: string,
): ProjectPage | ProjectPageProblem => {
	const decoded = decodeProjectPage(body);
	if (Option.isNone(decoded)) return { _tag: "Malformed" };
	const page = decoded.value;

	const version = page.meta["api-version"];
	if (version.split(".")[0] !== "1") return { _tag: "UnsupportedVersion", version };

	const name = normalizeName(page.name);
	const files: Array<ListedFile> = [];
	const sidecars = new Map<string, ReadonlyArray<DistHash>>();
	const sizes = new Map<string, number>();
	for (const raw of page.files) {
		const file = readFile(raw, name, pageUrl);
		if (file === undefined) continue;
		if (file.sidecar !== undefined) sidecars.set(file.dist.tarball, file.sidecar);
		if (file.size !== undefined) sizes.set(file.dist.tarball, file.size);
		files.push(file);
	}

	return {
		_tag: "Read",
		packument: { name, distTags: {}, versions: manifestsOf(name, files) },
		sidecars,
		sizes,
	};
};
