import { isProjectName, normalizeName } from "../names.js";

/** One `Requires-Dist` line, split into its PEP 508 parts. */
export type Requirement = {
	/** The project's normalized name. */
	readonly name: string;
	readonly extras: ReadonlyArray<string>;
	/** The version specifier, with no spaces or parentheses: `<4,>=2`. Empty for any version. */
	readonly specifier: string;
	/** A direct reference's URL, from `name @ url`. */
	readonly url: string | undefined;
	/** The environment marker after `;`, as written. */
	readonly marker: string | undefined;
};

// A name, then optional `[extras]`, then the rest: a specifier, `@ url`, or nothing.
const REQUIREMENT_RE = /^\s*([a-z0-9][a-z0-9._-]*)\s*(?:\[([^\]]*)\])?\s*(.*)$/i;

/** Where a marker starts in a direct reference: a `;` after whitespace, which a URL cannot hold. */
const URL_MARKER_RE = /\s;\s*/;

/**
 * Reads one `Requires-Dist` value: `idna<4,>=2.5`, `PySocks (!=1.5.7,>=1.5.6) ; extra == 'socks'`
 * or `pkg @ https://host/pkg.whl`. Returns `undefined` for a line that is not a requirement.
 *
 * Only the line is split. Whether the specifier or the marker is well formed is
 * left to whoever reads them.
 */
export const parseRequirement = (line: string): Requirement | undefined => {
	const [, rawName = "", rawExtras, rest = ""] = REQUIREMENT_RE.exec(line) ?? [];
	if (!isProjectName(rawName)) return undefined;
	const name = normalizeName(rawName);
	const extras = (rawExtras ?? "")
		.split(",")
		.flatMap((extra) => (extra.trim() === "" ? [] : normalizeName(extra.trim())));

	if (rest.startsWith("@")) {
		const [url = "", marker] = rest.slice(1).trim().split(URL_MARKER_RE, 2);
		if (url === "") return undefined;
		return { name, extras, specifier: "", url, marker: marker?.trim() || undefined };
	}

	const semicolon = rest.indexOf(";");
	const versions = semicolon === -1 ? rest : rest.slice(0, semicolon);
	const marker = semicolon === -1 ? undefined : rest.slice(semicolon + 1).trim();
	// PEP 508 allows a trailing comma, `(>=2.5, <4,)`, which a printed spec should not carry.
	const specifier = versions.replace(/[\s()]/g, "").replace(/,$/, "");
	return { name, extras, specifier, url: undefined, marker: marker || undefined };
};

/**
 * A marker with each quoted string replaced, so a word inside one is never
 * read as syntax: an empty one by `''`, any other by `'_'`.
 */
const withoutStrings = (marker: string): string =>
	marker.replace(/'[^']*'|"[^"]*"/g, (quoted) => (quoted.length === 2 ? "''" : "'_'"));

/**
 * Whether a marker holds only when an extra is asked for: an `extra ==`
 * comparison with a named extra, joined to the rest by `and` alone. A marker
 * with an `or` is not read as one, so its edge is followed, and neither is
 * `extra == ''`, which holds when none is asked for.
 */
export const requiresExtra = (marker: string | undefined): boolean => {
	if (marker === undefined) return false;
	const syntax = withoutStrings(marker);
	if (/\bor\b/.test(syntax)) return false;
	return /\bextra\s*==\s*'_'|'_'\s*==\s*extra\b/.test(syntax);
};
