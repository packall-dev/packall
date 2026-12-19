import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	redirect,
} from "@tanstack/react-router";
import { expect, it } from "vitest";

import { resolveDocsEntry } from "../src/features/docs/entry";

const sampleDefaults = {
	cli: "1.7.0",
	core: "2.4.1",
	"registry-npm": "1.2.0",
};

function routerAt(href: string) {
	const root = createRootRoute();
	const docs = createRoute({
		getParentRoute: () => root,
		path: "docs/$",
		loader: ({ location }) => {
			const entry = resolveDocsEntry(location, sampleDefaults);
			if (entry.kind === "redirect") throw redirect({ href: entry.href, replace: true });
			return entry.slugs.join("/");
		},
	});
	return createRouter({
		origin: "https://docs.test",
		routeTree: root.addChildren([docs]),
		history: createMemoryHistory({ initialEntries: [href] }),
		isServer: false,
	});
}

it("opens unversioned general documentation without assigning a package edition", async () => {
	const router = routerAt("/docs/?from=navigation#where-to-go-next");
	await router.load();
	expect(router.state.location.pathname).toBe("/docs/");
	expect(router.state.location.searchStr).toBe("?from=navigation");
	expect(router.state.location.hash).toBe("where-to-go-next");
	expect(router.state.matches.at(-1)?.loaderData).toBe("");
});

it.each(["getting-started", "guides/ci", "troubleshooting", "changelog"])(
	"serves general page %s unversioned",
	async (page) => {
		const router = routerAt(`/docs/${page}`);
		await router.load();
		expect(router.state.location.pathname).toBe(`/docs/${page}`);
		expect(router.state.matches.at(-1)?.loaderData).toBe(page);
	},
);

it.each(["", "/"])("redirects /docs/cli%s to its default edition", async (slash) => {
	const router = routerAt(`/docs/cli${slash}?from=nav#install`);
	await router.load();
	expect(router.state.location.pathname).toBe("/docs/cli/versions/1.7.0");
	expect(router.state.location.searchStr).toBe("?from=nav");
	expect(router.state.location.hash).toBe("install");
	expect(router.state.matches.at(-1)?.loaderData).toBe("cli/versions/1.7.0");
});

it.each(["cli/changelog", "cli/versions/next", "api", "api/cli", "changelog/cli", "toString"])(
	"reads /docs/%s as a page",
	(page) => {
		const location = { pathname: `/docs/${page}`, searchStr: "", hash: "" };
		expect(resolveDocsEntry(location, sampleDefaults)).toEqual({
			kind: "page",
			slugs: page.split("/"),
			canonicalPath: `/docs/${page}`,
		});
	},
);
