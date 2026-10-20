import * as Option from "effect/Option";

import type { DistHash, PackageDist, PackageManifest, Packument } from "@packall/core";
import { HashEncoding } from "@packall/core";
import { versionOfFile } from "./files.js";
import { normalizeName } from "./names.js";
import { decodeProjectFile, decodeProjectPage } from "./schemas/project-page.js";

/** A version of a PyPI project. Its edges are not read yet, so it has none. */
export type PypiManifest = PackageManifest<undefined, undefined>;

/** A PyPI project, as its Simple API page lists it. */
export type PypiPackument = Packument<undefined, undefined>;

/** Why a project page could not be read. */
export type ProjectPageProblem =
	/** The body is not a PEP 691 page. */
	| { readonly _tag: "Malformed" }
	/** The page is written in a major version of the API this reader does not know. */
	| { readonly _tag: "UnsupportedVersion"; readonly version: string };

/**
 * Reads a PEP 691 JSON project page into a `Packument`.
 *
 * Each file is grouped under the version its file name holds, as the name
 * spells it, and becomes one dist of that version in the order the page lists
 * them. A relative `url` is read against `pageUrl`. A file whose name is
 * neither a wheel nor an sdist is left out, and so is one whose name holds a
 * path separator, and an entry missing its name or a URL that can be read.
 * Each of a file's hashes is read as a hex digest, which its download is
 * verified against.
 *
 * The project's name is the page's own, normalized, and a version is listed
 * only when it has a file. The page carries no tags.
 */
export const parseProjectPage = (
	body: unknown,
	pageUrl: string,
): { readonly _tag: "Read"; readonly packument: PypiPackument } | ProjectPageProblem => {
	const decoded = decodeProjectPage(body);
	if (Option.isNone(decoded)) return { _tag: "Malformed" };
	const page = decoded.value;

	const version = page.meta["api-version"];
	if (version.split(".")[0] !== "1") return { _tag: "UnsupportedVersion", version };

	const name = normalizeName(page.name);
	const dists = new Map<string, Array<PackageDist>>();
	for (const raw of page.files) {
		const file = decodeProjectFile(raw);
		if (Option.isNone(file)) continue;
		const { filename, url, hashes = {} } = file.value;
		// The name becomes a path under the bundle, so it may name a file only.
		if (/[/\\]/.test(filename)) continue;
		const fileVersion = versionOfFile(name, filename);
		if (fileVersion === undefined || !URL.canParse(url, pageUrl)) continue;

		const dist: PackageDist = {
			tarball: new URL(url, pageUrl).href,
			filename,
			hashes: Object.entries(hashes).map(([algorithm, digest]): DistHash => ({
				algorithm: algorithm.toLowerCase(),
				digest,
				encoding: HashEncoding.Hex,
			})),
		};
		const listed = dists.get(fileVersion);
		if (listed === undefined) dists.set(fileVersion, [dist]);
		else listed.push(dist);
	}

	const versions: Record<string, PypiManifest> = {};
	for (const [fileVersion, [first, ...rest]] of dists) {
		if (first === undefined) continue;
		versions[fileVersion] = {
			name,
			version: fileVersion,
			edges: [],
			metadata: undefined,
			dists: [first, ...rest],
		};
	}

	return { _tag: "Read", packument: { name, distTags: {}, versions } };
};
