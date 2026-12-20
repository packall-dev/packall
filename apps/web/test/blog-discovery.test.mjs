import { expect, it, vi } from "vitest";

import { Route as search } from "../src/routes/api/search";
import { Route as rss } from "../src/routes/rss[.]xml";
import server from "../src/server";

vi.mock("@tanstack/react-start/server-entry", () => ({
	createServerEntry: (entry) => entry,
	default: { fetch: () => new Response("HTML") },
}));
vi.mock("../src/router", () => ({
	getRouter: () => ({
		getMatchedRoutes: () => [null, null, { options: { component: () => null } }],
	}),
}));
vi.mock("../src/pages/landing/markdown", () => ({}));
vi.mock("../src/features/docs/markdown", () => ({}));
vi.mock("../src/features/docs/agent-files", () => ({}));
vi.mock("../src/features/docs", () => ({
	source: { getPages: () => [], getPageTree: () => ({ children: [] }) },
}));

// Stand in for Vite's MDX imports, retaining the public file selection and Fumadocs loader.
vi.mock("fumadocs-mdx/macro", async () => {
	const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	const { visibleFiles } = await import("../scripts/content");
	const dir = mkdtempSync(join(tmpdir(), "packall-blog-"));
	try {
		writeFileSync(join(dir, "hidden.mdx"), "---\ndraft: true\n---\n");
		writeFileSync(join(dir, "control.mdx"), "---\ndraft: false\n---\n");
		const files = visibleFiles(dir, false).map((path) => ({
			type: "page",
			path,
			data: {
				title: path,
				description: "Post",
				date: "2026-01-01",
				author: "Editor",
				load: async () => ({ structuredData: { headings: [], contents: [] } }),
			},
		}));
		return { defineDocs: () => ({ toFumadocsSource: () => ({ files }) }) };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

function request(slug, accept) {
	return server.fetch(new Request("https://packall.test/blog/" + slug, { headers: { accept } }));
}

it.each(["missing", "hidden"])("negotiates a 404 for %s", async (slug) => {
	const markdown = await request(slug, "text/markdown");
	expect(markdown.status).toBe(404);
	expect(await markdown.text()).toContain("# Page not found");
});

it.each([
	["missing", "application/json"],
	["missing", "application/problem+json"],
	["hidden", "application/json"],
	["hidden", "application/problem+json"],
])("returns a problem for %s with %s", async (slug, accept) => {
	const response = await request(slug, accept);
	expect(response.status).toBe(404);
	expect(response.headers.get("content-type")).toBe(accept);
	expect(await response.json()).toMatchObject({ status: 404, instance: "/blog/" + slug });
});

it("keeps the published post HTML-only", async () => {
	expect((await request("control", "text/markdown")).status).toBe(406);
	expect(await (await request("control", "application/json")).text()).toBe("HTML");
});

it.each([
	["RSS", rss],
	["search", search],
])("lists only published posts in %s", async (_, route) => {
	const response = await route.options.server.handlers.GET();
	const body = await response.text();
	expect(body).toContain("/blog/control");
	expect(body).not.toContain("hidden.mdx");
	expect(body).not.toContain("/blog/hidden");
});
