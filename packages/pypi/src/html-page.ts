/** A start tag: its name lowercased, and each attribute's first value, by lowercased name. */
type StartTag = {
	readonly name: string;
	readonly attributes: ReadonlyMap<string, string>;
};

const TAG_NAME_RE = /[A-Za-z][^\s/>]*/y;
const ATTRIBUTE_RE = /[\s/]*(?:([^\s/>][^\s/>=]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]*))?)?/y;
const QUOTED_RE = /^(["']).*\1$/s;

/** Elements whose content is text up to their own end tag, so a `<a` inside is not a link. */
const RAW_TEXT_END_RE: ReadonlyMap<string, RegExp> = new Map([
	["script", /<\/script[\s/>]/giu],
	["style", /<\/style[\s/>]/giu],
	["textarea", /<\/textarea[\s/>]/giu],
	["title", /<\/title[\s/>]/giu],
]);

const REFERENCE_RE = /&(?:#(\d+)|#[xX]([0-9A-Fa-f]+)|(amp|lt|gt|quot|apos|nbsp));/g;
const NAMED_REFERENCES: Readonly<Record<string, string>> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: String.fromCodePoint(0xa0),
};

/** What a reference to no character, or to a surrogate, decodes to. */
const REPLACEMENT_CHARACTER = String.fromCodePoint(0xfffd);

const codePoint = (value: number): string =>
	value > 0 && value <= 0x10ffff && (value < 0xd800 || value > 0xdfff)
		? String.fromCodePoint(value)
		: REPLACEMENT_CHARACTER;

/**
 * An attribute value with its numeric references and the named ones a link's
 * attributes use decoded. Any other named reference is left as written.
 */
const decodeReferences = (value: string): string =>
	value.replace(REFERENCE_RE, (_, decimal?: string, hex?: string, name?: string) =>
		decimal !== undefined
			? codePoint(Number.parseInt(decimal, 10))
			: hex !== undefined
				? codePoint(Number.parseInt(hex, 16))
				: (NAMED_REFERENCES[name ?? ""] ?? ""),
	);

/** A value as written, without the quotes around it. */
const unquoted = (value: string): string => (QUOTED_RE.test(value) ? value.slice(1, -1) : value);

/** Where the tag opened at `start` ends, and the tag, or `undefined` for one the input cuts off. */
const readStartTag = (
	html: string,
	start: number,
): { readonly tag: StartTag; readonly end: number } | undefined => {
	TAG_NAME_RE.lastIndex = start + 1;
	const [name = ""] = TAG_NAME_RE.exec(html) ?? [];
	const attributes = new Map<string, string>();
	let at = start + 1 + name.length;
	while (at < html.length && html[at] !== ">") {
		ATTRIBUTE_RE.lastIndex = at;
		const [whole = "", key = "", value = ""] = ATTRIBUTE_RE.exec(html) ?? [];
		const attribute = key.toLowerCase();
		if (attribute !== "" && !attributes.has(attribute)) {
			attributes.set(attribute, decodeReferences(unquoted(value)));
		}
		at += Math.max(whole.length, 1);
	}
	return at >= html.length
		? undefined
		: { tag: { name: name.toLowerCase(), attributes }, end: at + 1 };
};

/**
 * Where markup at `at` that opens no start tag closes, or -1 where it never
 * does: a comment at `-->`, an end tag, a doctype and any other `<!…>` or
 * `<?…>` at the next `>`. A `<` that opens none of these is text, and closes
 * where it is.
 */
const markupEnd = (html: string, at: number): number => {
	if (html.startsWith("<!--", at)) {
		const end = html.indexOf("-->", at + 2);
		return end === -1 ? -1 : end + 2;
	}
	return ["/", "!", "?"].includes(html[at + 1] ?? "") ? html.indexOf(">", at) : at;
};

/** Where the next start tag at or after `from` opens, or -1 for none. */
const nextStartTag = (html: string, from: number): number => {
	let at = html.indexOf("<", from);
	while (at !== -1 && !/[A-Za-z]/.test(html[at + 1] ?? "")) {
		const close = markupEnd(html, at);
		at = close === -1 ? -1 : html.indexOf("<", close + 1);
	}
	return at;
};

/** Where the content of a `name` element that starts at `from` ends: its end tag for raw text, or else `from`. */
const contentEnd = (html: string, name: string, from: number): number => {
	const endTag = RAW_TEXT_END_RE.get(name);
	if (endTag === undefined) return from;
	endTag.lastIndex = from;
	return endTag.exec(html)?.index ?? html.length;
};

/**
 * The start tags of an HTML document, in order, as an HTML parser tokenizes
 * them: comments, doctypes and end tags are skipped, and so is the text of a
 * `script`, `style`, `textarea` or `title` element. A tag the document ends
 * inside is dropped.
 */
const startTags = (html: string): ReadonlyArray<StartTag> => {
	const tags: Array<StartTag> = [];
	for (let at = nextStartTag(html, 0); at !== -1;) {
		const read = readStartTag(html, at);
		if (read === undefined) break;
		tags.push(read.tag);
		at = nextStartTag(html, contentEnd(html, read.tag.name, read.end));
	}
	return tags;
};

/** The hash algorithms Python's `hashlib` guarantees, which PEP 503 lets a fragment name. */
const HASH_ALGORITHMS = new Set([
	"md5",
	"sha1",
	"sha224",
	"sha256",
	"sha384",
	"sha512",
	"sha3_224",
	"sha3_256",
	"sha3_384",
	"sha3_512",
	"blake2b",
	"blake2s",
]);

const HASH_RE = /^([A-Za-z0-9_]+)=([0-9A-Fa-f]+)$/;

/** `sha256=<hex>` as PEP 691's `{ sha256: <hex> }`, or `undefined` for anything else. */
const hashOf = (value: string): Readonly<Record<string, string>> | undefined => {
	const [, algorithm = "", digest = ""] = HASH_RE.exec(value) ?? [];
	const name = algorithm.toLowerCase();
	return HASH_ALGORITHMS.has(name) ? { [name]: digest } : undefined;
};

/** A `data-core-metadata` value as PEP 691's `core-metadata`: its hash, or `true` without one. */
const sidecarOf = (value: string | undefined): Readonly<Record<string, string>> | boolean =>
	value === undefined || value === "false" ? false : (hashOf(value) ?? true);

/** A URL path segment with its percent escapes decoded, or `undefined` where one is not UTF-8. */
const percentDecoded = (segment: string): string | undefined => {
	try {
		return decodeURIComponent(segment);
	} catch {
		return undefined;
	}
};

/** One anchor as a PEP 691 file entry, or `undefined` for one that links to no file. */
const fileOf = (attributes: ReadonlyMap<string, string>, base: string): object | undefined => {
	const href = attributes.get("href");
	if (href === undefined || !URL.canParse(href, base)) return undefined;
	const url = new URL(href, base);
	const hashes = hashOf(url.hash.slice(1)) ?? {};
	url.hash = "";
	const filename = percentDecoded(url.pathname.slice(url.pathname.lastIndexOf("/") + 1));
	if (filename === undefined) return undefined;
	const yanked = attributes.get("data-yanked");
	const requiresPython = attributes.get("data-requires-python");
	return {
		filename,
		url: url.href,
		hashes,
		...(yanked === undefined ? {} : { yanked: yanked === "" ? true : yanked }),
		...(requiresPython === undefined ? {} : { "requires-python": requiresPython }),
		"core-metadata": sidecarOf(
			attributes.get("data-core-metadata") ?? attributes.get("data-dist-info-metadata"),
		),
	};
};

/**
 * A PEP 503 HTML project page, in the shape of the PEP 691 JSON page that
 * lists the same files, or `undefined` for a body that holds no HTML element.
 *
 * Each anchor with an `href` is a file, named by the last segment of its URL.
 * Its URL is read against the document's first `<base href>` or else
 * `pageUrl`, and loses its fragment, which gives the file's hash where it
 * names a `hashlib` algorithm and a hex digest. `data-requires-python`,
 * `data-yanked` and `data-core-metadata`, or the older
 * `data-dist-info-metadata`, become the entry's `requires-python`, `yanked` and
 * `core-metadata`. The API version is the `pypi:repository-version` meta tag's,
 * and 1.0 without one, as PEP 629 says.
 */
export const readHtmlPage = (
	html: string,
	project: string,
	pageUrl: string,
): object | undefined => {
	const tags = startTags(html);
	if (tags.length === 0) return undefined;

	const baseHref = tags
		.find((tag) => tag.name === "base" && tag.attributes.has("href"))
		?.attributes.get("href");
	const base =
		baseHref !== undefined && URL.canParse(baseHref, pageUrl)
			? new URL(baseHref, pageUrl).href
			: pageUrl;
	const version = tags
		.find(
			(tag) =>
				tag.name === "meta" && tag.attributes.get("name") === "pypi:repository-version",
		)
		?.attributes.get("content");

	return {
		meta: { "api-version": version?.trim() ?? "1.0" },
		name: project,
		files: tags.flatMap((tag) =>
			tag.name === "a" ? (fileOf(tag.attributes, base) ?? []) : [],
		),
	};
};
