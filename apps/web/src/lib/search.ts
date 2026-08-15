/**
 * The query string, read as a command line reads.
 *
 * Two directions, and they are not symmetrical. **Reading** is the router's:
 * its default parser already collects a repeated key into a list and strips the
 * `?`, so there is nothing to replace — what it does *additionally* is guess a
 * type from the spelling (`timeout=10000` arrives as a number, `verify=false`
 * as a boolean, `spec=react@18` as a string), and `SearchValuesSchema` below
 * undoes that guess. **Writing** is ours, because `URLSearchParams` escapes the
 * punctuation a spec is made of and the whole argument for query parameters
 * over an encoded blob is that the URL says what the command says.
 *
 * Normalising back to text rather than keeping the guess is the point of the
 * schema. A URL has one type and it is `string`; the flag descriptors already
 * know what each parameter means, and two authorities on that question is one
 * too many — `timeout=1e4` and `layout=010` are the cases where qss's guess and
 * the flag's own parser disagree, and the flag's is the one that has to win.
 */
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
 */
export const SearchValuesSchema = Schema.Record(Schema.String, Schema.Unknown).pipe(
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
 * Ours rather than the router's, for one reason each way: the router's encoder
 * holds a single value per key — it is `URLSearchParams.set` — so a repeated
 * `spec` cannot be written at all, and what it does write is escaped past
 * reading. Its *parser* handles both, which is why only this half is replaced.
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
