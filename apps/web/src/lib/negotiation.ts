import { isMarkdownPreferred } from "fumadocs-core/negotiation";

/** The media types a request can name to ask for Markdown. */
const markdownMediaTypes = ["text/markdown", "text/x-markdown"];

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
 * HTML, and with `next()` otherwise. Every response it returns carries
 * `Vary: Accept`, so a cache keeps the two forms of one URL apart.
 */
export async function negotiate(negotiation: Negotiation): Promise<Response> {
	const { request, represent, next } = negotiation;
	const url = new URL(request.url);

	if (!isMarkdownPreferred(request, { markdownMediaTypes })) return varyOnAccept(await next());

	const representation = await represent(url);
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
			// The router answers 406 when the request accepts no HTML at all.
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
