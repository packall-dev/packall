import * as Schema from "effect/Schema";
import * as Getter from "effect/SchemaGetter";

/** What a URL can carry: one value per key, or the same key more than once. */
export type SearchValues = Record<string, string | ReadonlyArray<string>>;

/** Everything a query parameter can arrive as, back to the text it was. */
const textOf = (value: unknown): string | undefined => {
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);

	return undefined;
};

/**
 * The parameters a route is willing to see.
 *
 * Lenient per entry, the way every other boundary in this repo is: a parameter
 * carrying something no URL could have produced — an object, a null, a nested
 * list — costs that parameter and not the link. What survives is text, or a
 * list of text, which is what a query string actually contains.
 *
 * Back to text, too, for a number or a boolean a caller put in a search object:
 * the flag descriptors decide what a parameter means, so a value reaches them
 * as the text a URL would carry.
 */
const SearchValuesSchema = Schema.Record(Schema.String, Schema.Unknown).pipe(
	Schema.decodeTo(
		Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Array(Schema.String)])),
		{
			decode: Getter.transform((raw: { readonly [key: string]: unknown }) => {
				const values: Record<string, string | ReadonlyArray<string>> = {};

				for (const [key, value] of Object.entries(raw)) {
					if (Array.isArray(value)) {
						values[key] = value.flatMap((item: unknown) => textOf(item) ?? []);
						continue;
					}

					const text = textOf(value);
					if (text !== undefined) values[key] = text;
				}

				return values;
			}),
			encode: Getter.passthroughSubtype(),
		},
	),
);

/**
 * `parseSearch`, as the router wants it.
 *
 * Every value stays the text it was. The router's default reads `3.10` as JSON
 * and hands on the number 3.1, and `--python 3.1` is a different interpreter.
 * A key given twice becomes a list, as `?spec=` is.
 */
export const parseSearch = (query: string): SearchValues => {
	const params = new URLSearchParams(query);

	return Object.fromEntries(
		Array.from(new Set(params.keys()), (key) => {
			const values = params.getAll(key);

			return [key, values.length === 1 ? (params.get(key) ?? "") : values];
		}),
	);
};

/**
 * `validateSearch`, as a route wants it.
 *
 * Total for any object, which is the only thing the router hands it — the
 * schema's own first stage accepts an unknown record and every entry inside it
 * is tolerated or dropped, so there is no failure left for a caller to handle.
 */
export const toSearchValues: (search: Record<string, unknown>) => SearchValues =
	Schema.decodeSync(SearchValuesSchema);

/**
 * The punctuation a package spec is made of, kept literal.
 *
 * `encodeURIComponent` escapes `@`, `,`, `/` and `:` because it is written for
 * *any* component of *any* URL, including the ones where those are delimiters.
 * In a query they are not — RFC 3986 admits all four — and
 * `?spec=%40babel%2Fcore%407.24.0` is not a link anybody can read, which is the
 * one thing this link exists to be.
 */
const literals: ReadonlyMap<string, string> = new Map([
	["%40", "@"],
	["%2C", ","],
	["%2F", "/"],
	["%3A", ":"],
]);

const encode = (text: string): string =>
	encodeURIComponent(text).replace(
		/%(?:40|2C|2F|3A)/g,
		(escaped) => literals.get(escaped) ?? escaped,
	);

/**
 * The query string a set of parameters composes to, including the leading `?`.
 *
 * Ours rather than the router's: the router's encoder holds a single value per
 * key — it is `URLSearchParams.set` — so a repeated `spec` cannot be written at
 * all, and what it does write is escaped past reading.
 */
export const toQueryString = (search: SearchValues): string => {
	const parts: Array<string> = [];

	for (const [key, value] of Object.entries(search)) {
		const occurrences = typeof value === "string" ? [value] : value;

		for (const occurrence of occurrences) {
			// A flag is its own name. `?dry-run=` round-trips just as well and
			// reads like a value somebody forgot to finish typing.
			parts.push(
				occurrence.length === 0 ? encode(key) : `${encode(key)}=${encode(occurrence)}`,
			);
		}
	}

	return parts.length === 0 ? "" : `?${parts.join("&")}`;
};

/**
 * `stringifySearch`, as the router wants it.
 *
 * The router owns the URL — the controls navigate, so the address bar follows
 * the command — which means this is the function that decides what a share link
 * looks like. It is deliberately generic rather than knowing anything about
 * flags: whatever a route puts in its search is coerced back to the text a URL
 * carries, and written plainly.
 */
export const stringifySearch = (search: Record<string, unknown>): string =>
	toQueryString(toSearchValues(search));
