/** The media types a request can name to ask for Markdown. */
const markdownMediaTypes = new Set(["text/markdown", "text/x-markdown"]);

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
 * The weights `accept` gives Markdown and HTML. Markdown counts only where a
 * range names a Markdown type: a wildcard accepts HTML just as much.
 */
function weights(accept: string | null) {
	const ranges = parseAccept(accept ?? "*/*");
	const markdown = Math.max(
		0,
		...ranges
			.filter(({ type, subtype }) => markdownMediaTypes.has(`${type}/${subtype}`))
			.map((range) => range.quality),
	);
	return { markdown, html: htmlQuality(ranges) };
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
	readonly next: () => Promise<Response>;
};

/**
 * Answers a request with Markdown when its `Accept` header prefers Markdown to
 * HTML, and with `next()` otherwise. A tie goes to Markdown. Every response it
 * returns carries `Vary: Accept`, so a cache keeps the two forms of one URL apart.
 */
export async function negotiate(negotiation: Negotiation): Promise<Response> {
	const { request, represent, next } = negotiation;
	const url = new URL(request.url);
	const { markdown, html } = weights(request.headers.get("accept"));

	if (markdown > 0 && markdown >= html) return inMarkdown(url, await represent(url), next);

	const response = await next();
	// The router refuses a request that names neither `text/html` nor `*/*`,
	// such as one that reaches HTML only through `text/*`.
	if (response.status !== 406 || markdown === 0) return varyOnAccept(response);
	return inMarkdown(url, await represent(url), () => Promise.resolve(response));
}

async function inMarkdown(
	url: URL,
	representation: Representation,
	next: () => Promise<Response>,
): Promise<Response> {
	switch (representation.kind) {
		case "markdown":
			return markdownResponse(representation.body, 200);
		case "redirect":
			return new Response(null, {
				status: 307,
				headers: { location: representation.href, vary: "Accept" },
			});
		case "missing":
			return markdownResponse(notFoundMarkdown(url), 404);
		case "html-only": {
			const response = await next();
			// The router answers 406 when the request accepts no HTML it recognises.
			return response.status === 406
				? markdownResponse(htmlOnlyMarkdown(url), 406)
				: varyOnAccept(response);
		}
	}
}

function markdownResponse(body: string, status: number) {
	return new Response(body, {
		status,
		headers: { "content-type": "text/markdown; charset=utf-8", vary: "Accept" },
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
