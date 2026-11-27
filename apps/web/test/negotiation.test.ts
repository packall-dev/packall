import { describe, expect, it } from "vitest";

import { negotiate } from "../src/lib/negotiation";
import type { Representation } from "../src/lib/negotiation";

const html = () =>
	Promise.resolve(new Response("<html></html>", { headers: { "content-type": "text/html" } }));

function request(accept: string, path = "/") {
	return new Request(`https://packall.test${path}`, { headers: { accept } });
}

function answer(accept: string, representation: Representation, next = html()) {
	return negotiate({
		request: request(accept),
		represent: async () => representation,
		next: () => next,
	});
}

const page = { kind: "markdown", body: "# packall" } as const;

describe("which form a request gets", () => {
	it.each([
		["text/markdown", "text/markdown; charset=utf-8"],
		["text/x-markdown", "text/markdown; charset=utf-8"],
		["text/html", "text/html"],
		["*/*", "text/html"],
		["text/plain", "text/html"],
		["text/markdown;q=0.5, text/html", "text/html"],
		["text/html;q=0.5, text/markdown", "text/markdown; charset=utf-8"],
		["text/markdown, text/html", "text/markdown; charset=utf-8"],
		["text/html, text/markdown", "text/markdown; charset=utf-8"],
		["text/markdown;q=0, text/html", "text/html"],
	])("answers Accept: %s with %s", async (accept, contentType) => {
		const response = await answer(accept, page);

		expect.soft(response.status).toBe(200);
		expect.soft(response.headers.get("content-type")).toBe(contentType);
		expect.soft(response.headers.get("vary")).toBe("Accept");
	});
});

it("adds Accept to a Vary header the HTML already has", async () => {
	const next = Promise.resolve(new Response("", { headers: { vary: "Sec-Fetch-Dest" } }));
	const response = await answer("text/html", page, next);

	expect(response.headers.get("vary")).toBe("Sec-Fetch-Dest, Accept");
});

it("sends the Markdown body", async () => {
	const response = await answer("text/markdown", page);

	expect(await response.text()).toBe("# packall");
});

it("redirects where the HTML redirects", async () => {
	const response = await answer("text/markdown", {
		kind: "redirect",
		href: "/docs/cli/versions/1.0.0",
	});

	expect.soft(response.status).toBe(307);
	expect.soft(response.headers.get("location")).toBe("/docs/cli/versions/1.0.0");
	expect.soft(response.headers.get("vary")).toBe("Accept");
});

it("answers a missing page with 404 and a Markdown link to the docs", async () => {
	const response = await negotiate({
		request: request("text/markdown", "/nope"),
		represent: async () => ({ kind: "missing" }),
		next: html,
	});

	expect.soft(response.status).toBe(404);
	expect.soft(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
	expect.soft(await response.text()).toContain("[Documentation](https://packall.test/docs)");
});

it("serves the HTML of a page with no Markdown form when the request accepts HTML", async () => {
	const response = await answer("text/markdown, text/html;q=0.5", { kind: "html-only" });

	expect.soft(response.status).toBe(200);
	expect.soft(response.headers.get("content-type")).toBe("text/html");
	expect.soft(response.headers.get("vary")).toBe("Accept");
});

it("explains in Markdown when the router refuses a request that accepts no HTML", async () => {
	const refused = Promise.resolve(Response.json({ error: "Only HTML" }, { status: 406 }));
	const response = await answer("text/markdown", { kind: "html-only" }, refused);

	expect.soft(response.status).toBe(406);
	expect.soft(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
	expect.soft(await response.text()).toContain("Accept: text/html");
});
