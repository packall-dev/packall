import * as Schema from "effect/Schema";
import * as Getter from "effect/SchemaGetter";

export type SearchValues = Record<string, string | ReadonlyArray<string>>;

const textOf = (value: unknown): string | undefined => {
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);

	return undefined;
};

/**
 * The parameters a route accepts, as text or lists of text. A value no URL could carry, such as an
 * object or a null, is dropped and the rest of the link survives.
 *
 * A number or a boolean in a search object becomes text again, because the flag descriptors decide
 * what a parameter means.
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
 * Parses a query for the router and keeps every value as text. The router's default reads `3.10` as
 * JSON and hands on the number 3.1, and `--python 3.1` is a different interpreter. A repeated key
 * becomes a list.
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

/** `validateSearch` for a route. It cannot fail on an object, which is all the router passes. */
export const toSearchValues: (search: Record<string, unknown>) => SearchValues =
	Schema.decodeSync(SearchValuesSchema);

/**
 * The punctuation in a package spec, kept literal so that a share link stays readable.
 * `encodeURIComponent` escapes these characters, although RFC 3986 allows all of them in a query.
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
 * The query string for `search`, with its leading `?`. The router's encoder holds one value per
 * key, so it cannot write a repeated `spec`.
 */
export const toQueryString = (search: SearchValues): string => {
	const parts: Array<string> = [];

	for (const [key, value] of Object.entries(search)) {
		const occurrences = typeof value === "string" ? [value] : value;

		for (const occurrence of occurrences) {
			// A flag is written as its bare name. `?dry-run=` parses the same and looks unfinished.
			parts.push(
				occurrence.length === 0 ? encode(key) : `${encode(key)}=${encode(occurrence)}`,
			);
		}
	}

	return parts.length === 0 ? "" : `?${parts.join("&")}`;
};

/** `stringifySearch` for the router, which writes the runner's share links. */
export const stringifySearch = (search: Record<string, unknown>): string =>
	toQueryString(toSearchValues(search));
