import type { Cursor } from "./cursor.js";
import { read, take, WHITESPACE_RE } from "./cursor.js";
import { readMarkerAt } from "./marker.js";
import { isProjectName, normalizeName } from "./names.js";

/** A PEP 508 requirement, split into its parts. */
export type Requirement = {
	/** The project's normalized name. */
	readonly name: string;
	/** The extras asked for, normalized, each once. */
	readonly extras: ReadonlyArray<string>;
	/** The version specifier, with no spaces, parentheses or trailing comma: `<4,>=2`. Empty for any version. */
	readonly specifier: string;
	/** A direct reference's URL, from `name @ url`. */
	readonly url: string | undefined;
	/** The environment marker after `;`, as written, which `parseMarker` reads. */
	readonly marker: string | undefined;
};

const NAME_RE = /\b[a-z0-9][a-z0-9._-]*\b/iy;
const OPEN_BRACKET_RE = /\[/y;
const CLOSE_BRACKET_RE = /\]/y;
const COMMA_RE = /,/y;
const AT_RE = /@/y;
const URL_RE = /[^ \t]+/y;
const SEMICOLON_RE = /;/y;
// What a specifier holds: anything up to the marker, and inside parentheses
// anything up to the closing one.
const BARE_SPECIFIER_RE = /[^;]*/y;
const PARENTHESIZED_SPECIFIER_RE = /\(([^)]*)\)/y;
// A clause's operator, and the whitespace PEP 508 allows after it.
const OPERATOR_SPACE_RE = /^(===|~=|==|!=|<=|>=|<|>)\s+/;

/** `[a, b]`, or none: the extras' names, normalized, or `undefined` when the brackets do not hold a list of names. */
const readExtras = (cursor: Cursor): ReadonlyArray<string> | undefined => {
	if (take(cursor, OPEN_BRACKET_RE) === undefined) return [];
	const extras = new Set<string>();
	take(cursor, WHITESPACE_RE);
	let name = take(cursor, NAME_RE);
	while (name !== undefined) {
		extras.add(normalizeName(name));
		take(cursor, WHITESPACE_RE);
		if (take(cursor, COMMA_RE) === undefined) break;
		take(cursor, WHITESPACE_RE);
		name = take(cursor, NAME_RE);
		if (name === undefined) return undefined;
	}
	take(cursor, WHITESPACE_RE);
	return take(cursor, CLOSE_BRACKET_RE) === undefined ? undefined : [...extras];
};

/** A specifier's clauses, each without the spaces around it and after its operator. PEP 508 allows one comma after the last, which is dropped. */
const clausesOf = (text: string): ReadonlyArray<string> => {
	const clauses = text.split(",").map((clause) => clause.trim().replace(OPERATOR_SPACE_RE, "$1"));
	const [last, beforeLast] = [clauses.at(-1), clauses.at(-2)];
	return last === "" && beforeLast !== undefined && beforeLast !== ""
		? clauses.slice(0, -1)
		: clauses;
};

/** A clause is text without whitespace. Whether it is a PEP 440 one is left to whoever reads it. */
const isClause = (clause: string): boolean => clause !== "" && !/\s/.test(clause);

/**
 * The specifier, with its spaces and one trailing comma dropped, or
 * `undefined` when a clause between commas is empty or holds whitespace
 * anywhere but after its operator.
 */
const readSpecifier = (cursor: Cursor): string | undefined => {
	const text =
		read(cursor, PARENTHESIZED_SPECIFIER_RE)?.[1] ?? take(cursor, BARE_SPECIFIER_RE) ?? "";
	if (text.trim() === "") return "";
	const clauses = clausesOf(text);
	return clauses.every(isClause) ? clauses.join(",") : undefined;
};

/** `; marker` and the whitespace after it, as written, or `undefined` when no marker reads there. */
const readMarker = (cursor: Cursor): string | undefined => {
	if (take(cursor, SEMICOLON_RE) === undefined) return undefined;
	const start = cursor.position;
	if (readMarkerAt(cursor) === undefined) return undefined;
	const marker = cursor.source.slice(start, cursor.position).trim();
	take(cursor, WHITESPACE_RE);
	return marker;
};

/** What follows a direct reference's URL: nothing, or whitespace and then a marker. */
const readUrlEnd = (cursor: Cursor): { readonly marker: string | undefined } | undefined => {
	if (cursor.position === cursor.source.length) return { marker: undefined };
	if (take(cursor, WHITESPACE_RE) === undefined) return undefined;
	if (cursor.position === cursor.source.length) return { marker: undefined };
	const marker = readMarker(cursor);
	return marker === undefined || cursor.position !== cursor.source.length
		? undefined
		: { marker };
};

/**
 * Reads a PEP 508 requirement: `idna<4,>=2.5`,
 * `PySocks (!=1.5.7,>=1.5.6) ; extra == 'socks'`, `requests[socks]>=2.31` or
 * `pkg @ https://host/pkg.whl`. Returns `undefined` for text that is not one,
 * or whose marker does not read.
 *
 * A URL ends at the first space or tab, so a marker after one needs
 * whitespace before its `;`. Whether each clause of the specifier is a PEP 440
 * one is left to whoever reads it.
 */
export const parseRequirement = (text: string): Requirement | undefined => {
	const cursor = { source: text, position: 0 };
	take(cursor, WHITESPACE_RE);
	const rawName = take(cursor, NAME_RE);
	if (rawName === undefined || !isProjectName(rawName)) return undefined;
	take(cursor, WHITESPACE_RE);
	const extras = readExtras(cursor);
	if (extras === undefined) return undefined;
	take(cursor, WHITESPACE_RE);
	const name = normalizeName(rawName);

	if (take(cursor, AT_RE) !== undefined) {
		take(cursor, WHITESPACE_RE);
		const url = take(cursor, URL_RE);
		const end = url === undefined ? undefined : readUrlEnd(cursor);
		if (end === undefined) return undefined;
		return { name, extras, specifier: "", url, marker: end.marker };
	}

	const specifier = readSpecifier(cursor);
	if (specifier === undefined) return undefined;
	take(cursor, WHITESPACE_RE);
	if (cursor.position === text.length) {
		return { name, extras, specifier, url: undefined, marker: undefined };
	}
	const marker = readMarker(cursor);
	if (marker === undefined || cursor.position !== text.length) return undefined;
	return { name, extras, specifier, url: undefined, marker };
};
