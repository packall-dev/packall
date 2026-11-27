/** The Markdown media types, in the order a tie between them is broken. */
const markdownMediaTypes = ["text/markdown", "text/x-markdown"];

type MediaRange = { readonly type: string; readonly subtype: string; readonly quality: number };

function parseAccept(accept: string): MediaRange[] {
	return accept.split(",").flatMap((part) => {
		const [range = "", ...params] = part.split(";");
		const [type, subtype] = range.trim().toLowerCase().split("/");
		if (!type || !subtype) return [];
		const q = params
			.map((param) => param.trim().toLowerCase())
			.find((param) => param.startsWith("q="));
		const quality = q === undefined ? 1 : Number(q.slice(2));
		return Number.isNaN(quality) ? [] : [{ type, subtype, quality }];
	});
}

/** How closely `range` names HTML: 0 when it does not match it at all. */
function htmlSpecificity({ type, subtype }: MediaRange) {
	if (type === "text" && subtype === "html") return 3;
	if (type === "text" && subtype === "*") return 2;
	if (type === "*" && subtype === "*") return 1;
	return 0;
}

// The weight `ranges` give HTML, read from the most specific range that
// matches it, so `text/html;q=0` outranks `text/*` and `*/*` (RFC 9110 §12.5.1).
function htmlQuality(ranges: readonly MediaRange[]) {
	let best = { specificity: 0, weight: 0 };
	for (const range of ranges) {
		const rank = htmlSpecificity(range);
		if (rank > best.specificity) best = { specificity: rank, weight: range.quality };
	}
	return best.weight;
}

/**
 * The Markdown type `ranges` weigh highest, and its weight. Only a range that
 * names a Markdown type counts: a wildcard accepts HTML just as much.
 */
function markdownChoice(ranges: readonly MediaRange[]) {
	let best = { mediaType: "", weight: 0 };
	for (const mediaType of markdownMediaTypes) {
		const named = ranges.filter((range) => `${range.type}/${range.subtype}` === mediaType);
		const weight = named.length === 0 ? 0 : Math.min(...named.map((range) => range.quality));
		if (weight > best.weight) best = { mediaType, weight };
	}
	return best;
}

/** What a URL has to offer a request that prefers Markdown. */
export type Representation =
	| { readonly kind: "markdown"; readonly body: string }
	| { readonly kind: "redirect"; readonly href: string }
	| { readonly kind: "html-only" }
	| { readonly kind: "missing" };

type Negotiation = {
	readonly request: Request;
	readonly represent: (url: URL) => Promise<Representation>;
	/** Renders the HTML. Called with `Accept: text/html` whenever HTML is the answer. */
	readonly render: (request: Request) => Promise<Response>;
};

/**
 * Answers a request that names a Markdown type with Markdown when it weighs
 * Markdown at least as high as HTML, and with HTML otherwise. A request that
 * names no Markdown type goes to `render` as it came. Every response carries
 * `Vary: Accept`, so a cache keeps the two forms of one URL apart.
 */
export async function negotiate(negotiation: Negotiation): Promise<Response> {
	const { request, represent, render } = negotiation;
	const ranges = parseAccept(request.headers.get("accept") ?? "");
	const markdown = markdownChoice(ranges);
	const named = ranges.some((range) =>
		markdownMediaTypes.includes(`${range.type}/${range.subtype}`),
	);
	if (!named || !["GET", "HEAD"].includes(request.method)) {
		return varyOnAccept(await render(request));
	}

	const html = htmlQuality(ranges);
	// With neither form acceptable, the header is disregarded and HTML sent.
	const asHtml = async () => varyOnAccept(await render(acceptingHtml(request)));
	if (markdown.weight === 0 || markdown.weight < html) return asHtml();

	const url = new URL(request.url);
	const representation = await represent(url);
	// HEAD gets the headers GET would, and no body.
	const inMarkdown = (body: string, status: number) =>
		markdownResponse(request.method === "HEAD" ? null : body, status, markdown.mediaType);
	switch (representation.kind) {
		case "markdown":
			return inMarkdown(representation.body, 200);
		case "redirect":
			return new Response(null, {
				status: 307,
				headers: { location: representation.href, vary: "Accept" },
			});
		case "missing":
			return inMarkdown(notFoundMarkdown(url), 404);
		case "html-only":
			return html > 0 ? asHtml() : inMarkdown(htmlOnlyMarkdown(url), 406);
	}
}

type MarkdownFile = {
	readonly request: Request;
	/** What the page the file belongs to offers in Markdown. */
	readonly representation: Representation;
	/** The path of the Markdown file for a page path, where a redirect sends the request. */
	readonly fileOf: (pagePath: string) => string;
};

/**
 * Answers a request for a page's Markdown file, such as `/docs/ci.md`. Unlike negotiation, it never
 * answers in HTML: a page with no Markdown form has no file, and gets a 404.
 */
export function markdownFile(file: MarkdownFile): Response {
	const { request, representation, fileOf } = file;
	const url = new URL(request.url);
	const body = (text: string) => (request.method === "HEAD" ? null : text);
	switch (representation.kind) {
		case "markdown":
			return markdownResponse(body(representation.body), 200, "text/markdown");
		case "redirect": {
			const target = new URL(representation.href, url);
			return new Response(null, {
				status: 307,
				headers: { location: `${fileOf(target.pathname)}${target.search}` },
			});
		}
		case "missing":
		case "html-only":
			return markdownResponse(body(notFoundMarkdown(url)), 404, "text/markdown");
	}
}

// The router answers only requests that name `text/html` or `*/*`, reads no
// weights, and matches case-sensitively, so the decision is made here.
function acceptingHtml(request: Request) {
	const headers = new Headers(request.headers);
	headers.set("accept", "text/html");
	return new Request(request, { headers });
}

function markdownResponse(body: string | null, status: number, mediaType: string) {
	return new Response(body, {
		status,
		headers: { "content-type": `${mediaType}; charset=utf-8`, vary: "Accept" },
	});
}

function varyOnAccept(response: Response) {
	const vary = response.headers.get("vary");
	if (vary?.split(",").some((name) => ["accept", "*"].includes(name.trim().toLowerCase()))) {
		return response;
	}
	const headers = new Headers(response.headers);
	headers.set("vary", vary ? `${vary}, Accept` : "Accept");
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

function notFoundMarkdown(url: URL) {
	return `# Page not found

Nothing is published at \`${url.pathname}\`.

- [Documentation](${new URL("/docs", url).href}): installing the CLI, its options, and the API reference.
- [Home](${new URL("/", url).href}): what packall does.
`;
}

function htmlOnlyMarkdown(url: URL) {
	return `# Available as HTML only

\`${url.pathname}\` has no Markdown form. Request it with \`Accept: text/html\`.

- [Documentation](${new URL("/docs", url).href}): available as Markdown.
`;
}
