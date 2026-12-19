import { describe, expect, it } from "vitest";

import { markdownPath } from "../src/lib/markdown";
import { markdownFile, negotiate } from "../src/lib/negotiation";
import type { Representation } from "../src/lib/negotiation";

const page = { kind: "markdown", body: "# packall" } as const;

/** Negotiates a request for `path`, recording the Accept header each render receives. */
async function answer(accept: string, representation: Representation, path = "/") {
	const rendered: string[] = [];
	const response = await negotiate({
		request: new Request(`https://packall.test${path}`, { headers: { accept } }),
		represent: async () => representation,
		render: async (request) => {
			rendered.push(request.headers.get("accept") ?? "");
			return new Response("<html></html>", { headers: { "content-type": "text/html" } });
		},
	});
	return { response, rendered };
}

describe("which form a request gets", () => {
	it.each([
		["text/markdown", "text/markdown; charset=utf-8"],
		["text/x-markdown", "text/x-markdown; charset=utf-8"],
		["Text/Markdown", "text/markdown; charset=utf-8"],
		["text/html", "text/html"],
		["*/*", "text/html"],
		["text/*", "text/html"],
		["text/plain", "text/html"],
		["text/markdown;q=0.5, text/html", "text/html"],
		["text/html;q=0.5, text/markdown", "text/markdown; charset=utf-8"],
		["text/markdown, text/html", "text/markdown; charset=utf-8"],
		["text/html, text/markdown", "text/markdown; charset=utf-8"],
		["text/markdown;q=0, text/html", "text/html"],
		["text/markdown;q=0.5, text/*", "text/html"],
		["Text/HTML;q=0.9, text/markdown;q=0.5", "text/html"],
		["text/html;q=0.1, text/*;q=0.9, text/markdown;q=0.8", "text/markdown; charset=utf-8"],
		["text/html;q=0, text/*, text/markdown;q=0.5", "text/markdown; charset=utf-8"],
		["*/*;q=0.1, text/markdown;q=0.2", "text/markdown; charset=utf-8"],
		["text/markdown;q=0, text/x-markdown;q=0.5, text/*", "text/html"],
		["text/markdown;q=0, text/x-markdown;q=0.5", "text/x-markdown; charset=utf-8"],
		["text/markdown;q=0.5, text/x-markdown", "text/x-markdown; charset=utf-8"],
	])("answers Accept: %s with %s", async (accept, contentType) => {
		const { response } = await answer(accept, page);

		expect.soft(response.status).toBe(200);
		expect.soft(response.headers.get("content-type")).toBe(contentType);
		expect.soft(response.headers.get("vary")).toBe("Accept");
	});
});

describe("what the renderer is asked for", () => {
	it.each(["text/html", "*/*", "text/*", "application/json"])(
		"passes Accept: %s on untouched when it names no Markdown type",
		async (accept) => {
			const { rendered } = await answer(accept, page);

			expect(rendered).toStrictEqual([accept]);
		},
	);

	it.each([
		"text/markdown;q=0.5, text/*",
		"Text/HTML;q=0.9, text/markdown;q=0.5",
		"text/markdown;q=0, text/*",
	])("asks for plain HTML when HTML wins over Accept: %s", async (accept) => {
		const { rendered } = await answer(accept, page);

		expect(rendered).toStrictEqual(["text/html"]);
	});

	it("asks for plain HTML when the request accepts neither form", async () => {
		const { response, rendered } = await answer("text/markdown;q=0, text/html;q=0", page);

		expect.soft(rendered).toStrictEqual(["text/html"]);
		expect.soft(response.headers.get("vary")).toBe("Accept");
	});
});

it("adds Accept to a Vary header the HTML already has", async () => {
	const response = await negotiate({
		request: new Request("https://packall.test/", { headers: { accept: "text/html" } }),
		represent: async () => page,
		render: async () => new Response("", { headers: { vary: "Sec-Fetch-Dest" } }),
	});

	expect(response.headers.get("vary")).toBe("Sec-Fetch-Dest, Accept");
});

it("sends the Markdown body", async () => {
	const { response } = await answer("text/markdown", page);

	expect(await response.text()).toBe("# packall");
});

it("redirects where the HTML redirects", async () => {
	const { response } = await answer("text/markdown", {
		kind: "redirect",
		href: "/docs/cli/versions/1.0.0",
	});

	expect.soft(response.status).toBe(307);
	expect.soft(response.headers.get("location")).toBe("/docs/cli/versions/1.0.0");
	expect.soft(response.headers.get("vary")).toBe("Accept");
});

it("answers a missing page with 404 and a Markdown link to the docs", async () => {
	const { response } = await answer("text/markdown", { kind: "missing" }, "/nope");

	expect.soft(response.status).toBe(404);
	expect.soft(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
	expect.soft(await response.text()).toContain("[Documentation](https://packall.test/docs)");
});

describe("a request that names JSON", () => {
	it.each([
		["application/json", "application/json"],
		["Application/JSON", "application/json"],
		["application/json, text/plain, */*", "application/json"],
		["application/json;q=0.5, text/html;q=0.4", "application/json"],
		["application/problem+json", "application/problem+json"],
		["application/json;q=0.5, application/problem+json", "application/problem+json"],
		["application/json;q=0, application/problem+json", "application/problem+json"],
		["application/json, text/html;q=0, text/markdown;q=0", "application/json"],
		["application/json, text/markdown;q=0.5", "application/json"],
	])("gets a missing page as a 404 for Accept: %s, typed %s", async (accept, contentType) => {
		const { response, rendered } = await answer(accept, { kind: "missing" }, "/api/nope");
		const problem: unknown = await response.json();

		expect.soft(rendered).toStrictEqual([]);
		expect.soft(response.status).toBe(404);
		expect.soft(response.headers.get("content-type")).toBe(contentType);
		expect.soft(response.headers.get("vary")).toBe("Accept");
		expect
			.soft(problem)
			.toMatchObject({ title: "Not Found", status: 404, instance: "/api/nope" });
		expect
			.soft(problem)
			.toHaveProperty("detail", expect.stringContaining("https://packall.test/llms.txt"));
	});

	it.each([
		"application/json;q=0.5, text/html",
		"application/json;q=0",
		"application/json;q=0, */*",
		"*/*",
		"text/html",
	])("leaves a missing page to the renderer for Accept: %s", async (accept) => {
		const { rendered } = await answer(accept, { kind: "missing" }, "/nope");

		expect(rendered).toStrictEqual([accept]);
	});

	it("leaves a published page to the renderer", async () => {
		const { rendered } = await answer("application/json", { kind: "html-only" }, "/run");

		expect(rendered).toStrictEqual(["application/json"]);
	});

	it("gets Markdown when it names that too", async () => {
		const { response } = await answer(
			"application/json, text/markdown",
			{ kind: "missing" },
			"/nope",
		);

		expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
	});

	it("gets no body for HEAD", async () => {
		const response = await negotiate({
			request: new Request("https://packall.test/nope", {
				method: "HEAD",
				headers: { accept: "application/json" },
			}),
			represent: async () => ({ kind: "missing" }),
			render: async () => new Response(""),
		});

		expect.soft(response.status).toBe(404);
		expect.soft(response.body).toBeNull();
	});
});

it("leaves a missing page to the HTML renderer when HTML wins", async () => {
	const { rendered } = await answer("text/markdown;q=0, text/*", { kind: "missing" }, "/nope");

	expect(rendered).toStrictEqual(["text/html"]);
});

it("serves the HTML of a page with no Markdown form when the request accepts HTML", async () => {
	const { response, rendered } = await answer("text/markdown, text/html;q=0.5", {
		kind: "html-only",
	});

	expect.soft(rendered).toStrictEqual(["text/html"]);
	expect.soft(response.headers.get("vary")).toBe("Accept");
});

it.each(["text/markdown", "text/html;q=0, text/markdown"])(
	"refuses a page with no Markdown form in Markdown for Accept: %s",
	async (accept) => {
		const { response, rendered } = await answer(accept, { kind: "html-only" }, "/run");

		expect.soft(rendered).toStrictEqual([]);
		expect.soft(response.status).toBe(406);
		expect.soft(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
		expect.soft(await response.text()).toContain("Accept: text/html");
	},
);

it("sends non-GET requests to the renderer as they came", async () => {
	const rendered: string[] = [];
	await negotiate({
		request: new Request("https://packall.test/", {
			method: "POST",
			headers: { accept: "text/markdown" },
		}),
		represent: async () => page,
		render: async (request) => {
			rendered.push(request.headers.get("accept") ?? "");
			return new Response("");
		},
	});

	expect(rendered).toStrictEqual(["text/markdown"]);
});

it.each([
	[page, 200],
	[{ kind: "missing" }, 404],
	[{ kind: "html-only" }, 406],
] as const)(
	"answers HEAD for %o with the GET status and headers and no body",
	async (representation, status) => {
		const response = await negotiate({
			request: new Request("https://packall.test/", {
				method: "HEAD",
				headers: { accept: "text/markdown" },
			}),
			represent: async () => representation,
			render: async () => new Response(""),
		});

		expect.soft(response.status).toBe(status);
		expect.soft(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
		expect.soft(response.headers.get("vary")).toBe("Accept");
		expect.soft(response.body).toBeNull();
	},
);

const file = (representation: Representation, method = "GET", path = "/docs/ci.md") =>
	markdownFile({
		request: new Request(`https://packall.test${path}`, { method }),
		representation,
		fileOf: markdownPath,
	});

describe("markdownFile", () => {
	it("sends the Markdown body as text/markdown", async () => {
		const response = file(page);

		expect.soft(response.status).toBe(200);
		expect.soft(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
		expect.soft(await response.text()).toBe("# packall");
	});

	it("sends HEAD the headers and no body", async () => {
		const response = file(page, "HEAD");

		expect.soft(response.status).toBe(200);
		expect.soft(await response.text()).toBe("");
	});

	it("redirects to the Markdown file of the page the HTML redirects to", () => {
		const response = file(
			{ kind: "redirect", href: "/docs/cli/versions/1.0.0?tab=a" },
			"GET",
			"/docs/cli.md",
		);

		expect.soft(response.status).toBe(307);
		expect.soft(response.headers.get("location")).toBe("/docs/cli/versions/1.0.0.md?tab=a");
	});

	it.each(["missing", "html-only"] as const)("answers a %s page with 404", async (kind) => {
		const response = file({ kind }, "GET", "/run.md");

		expect.soft(response.status).toBe(404);
		expect.soft(await response.text()).toContain("Nothing is published at `/run.md`");
	});
});
