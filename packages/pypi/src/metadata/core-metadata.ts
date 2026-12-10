import type { Edge, FileMetadata } from "@packall/core";
import { parseRequirement } from "../requirement.js";

/** What PyPI keeps on an edge: the parts of its `Requires-Dist` line the engine does not read. */
export type PypiEdgeMetadata = {
	/** The extras the dependency is asked for with: `socks` in `requests[socks]`. */
	readonly extras: ReadonlyArray<string>;
	/** The environment marker the line ends with, as written, when it has one. */
	readonly marker: string | undefined;
	/** The URL of a direct reference, `pkg @ https://…`, which no index serves. */
	readonly url: string | undefined;
};

/** The label of every edge a `Requires-Dist` line gives. */
export const REQUIRES_LABEL = "requires";

/** The fields of a core metadata file that say what a version depends on. */
type CoreMetadata = {
	/** `Metadata-Version`, as written. */
	readonly version: string | undefined;
	readonly requiresDist: ReadonlyArray<string>;
	/** The fields `Dynamic` names, in lower case. */
	readonly dynamic: ReadonlyArray<string>;
};

/**
 * Reads the header of a core metadata file: `METADATA` in a wheel, its PEP 658
 * sidecar, or `PKG-INFO` in an sdist. The header ends at the first blank line,
 * and a line starting with whitespace continues the field above it.
 */
const parseCoreMetadata = (text: string): CoreMetadata => {
	const fields: Array<[string, string]> = [];
	// Values reach the terminal in warnings, so no control character but a tab
	// or a line break survives, or the file could write escape sequences there.
	for (const line of text.replaceAll(/[^\P{Cc}\t\n]/gu, "").split("\n")) {
		if (line.trim() === "") break;
		const last = fields.at(-1);
		if (/^\s/.test(line) && last !== undefined) {
			last[1] = `${last[1]} ${line.trim()}`;
			continue;
		}
		const colon = line.indexOf(":");
		if (colon > 0)
			fields.push([line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()]);
	}
	const valuesOf = (field: string) =>
		fields.flatMap(([key, value]) => (key === field ? value : []));

	return {
		version: valuesOf("metadata-version")[0],
		requiresDist: valuesOf("requires-dist"),
		dynamic: valuesOf("dynamic").map((field) => field.toLowerCase()),
	};
};

/** The edge one `Requires-Dist` line gives, or nothing for a line that is no requirement. */
const edgeOf = (line: string): ReadonlyArray<Edge<PypiEdgeMetadata>> => {
	const requirement = parseRequirement(line);
	if (requirement === undefined) return [];
	const { name, extras, specifier, url, marker } = requirement;
	return [
		{
			name,
			requirement: url ?? specifier,
			// An edge with a marker may apply to no environment, so it is optional
			// unless `PypiEcosystem.requiresEdge`, which is handed the extras asked
			// for, says otherwise.
			optional: marker !== undefined,
			label: REQUIRES_LABEL,
			metadata: { extras, marker, url },
		},
	];
};

/** A `Metadata-Version` this reader knows: major 1 or 2, with any minor, as later minors only add fields. */
const KNOWN_VERSION_RE = /^[12]\.\d+$/;

/** Whether a known `Metadata-Version` is at least 2.2, from which an sdist's fields are static unless `Dynamic` names them. */
const isStatic = (version: string): boolean => {
	const [major = 0, minor = 0] = version.split(".").map(Number);
	return major === 2 && minor >= 2;
};

/**
 * What a core metadata file says about its version's dependencies. A file
 * that names no `Metadata-Version`, which every version of the format
 * requires, is not one, and cannot say. Nor can one whose `Metadata-Version`
 * is not 1.x or 2.x, which the format's later majors may change.
 *
 * A wheel's file is what pip reads when it installs the wheel, so its
 * `Requires-Dist` is the answer. An sdist's `PKG-INFO` is the answer only when
 * PEP 643 makes it binding: `Metadata-Version` 2.2 or later, with
 * `Requires-Dist` not named in `Dynamic`. Otherwise building the sdist may
 * declare other dependencies, and the file cannot say.
 */
export const readCoreMetadata = (
	text: string,
	source: "wheel" | "sdist",
): FileMetadata<PypiEdgeMetadata> => {
	const metadata = parseCoreMetadata(text);
	if (metadata.version === undefined) {
		return { _tag: "Unknown", reason: "its core metadata names no Metadata-Version" };
	}
	if (!KNOWN_VERSION_RE.test(metadata.version)) {
		return {
			_tag: "Unknown",
			reason: `its core metadata is Metadata-Version ${JSON.stringify(metadata.version)}, which this reader does not know`,
		};
	}
	if (source === "sdist" && !isStatic(metadata.version)) {
		return {
			_tag: "Unknown",
			reason: `its PKG-INFO is Metadata-Version ${metadata.version}, whose dependencies a build may change`,
		};
	}
	if (source === "sdist" && metadata.dynamic.includes("requires-dist")) {
		return { _tag: "Unknown", reason: "its PKG-INFO leaves Requires-Dist to the build" };
	}
	return { _tag: "Read", edges: metadata.requiresDist.flatMap(edgeOf) };
};
