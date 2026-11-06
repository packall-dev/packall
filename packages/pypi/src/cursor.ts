/** A position in text being read, which each read moves past what it took. */
export type Cursor = { readonly source: string; position: number };

/** Matches sticky `pattern` at the cursor and moves past the match, or matches nothing. */
export const read = (cursor: Cursor, pattern: RegExp): RegExpExecArray | undefined => {
	pattern.lastIndex = cursor.position;
	const match = pattern.exec(cursor.source) ?? undefined;
	if (match !== undefined) cursor.position += match[0].length;
	return match;
};

/** The text sticky `pattern` takes at the cursor, which it moves past, or `undefined`. */
export const take = (cursor: Cursor, pattern: RegExp): string | undefined =>
	read(cursor, pattern)?.[0];

/** Spaces and tabs, the whitespace PEP 508 allows between tokens. */
export const WHITESPACE_RE = /[ \t]+/y;
