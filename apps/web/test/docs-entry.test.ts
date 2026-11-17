import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";
import { expect, it } from "vitest";

import editions from "../content/package-editions.json" with { type: "json" };
import { canonicalizeDocsEntry, docsEntrySlugs } from "../src/features/docs/entry";

function routerAt(href: string) {
	const root = createRootRoute();
	const docs = createRoute({
		getParentRoute: () => root,
		path: "docs/$",
		loader: ({ location }) => docsEntrySlugs(location).join("/"),
	});
	return createRouter({
		origin: "https://docs.test",
		routeTree: root.addChildren([docs]),
		history: createMemoryHistory({ initialEntries: [href] }),
		isServer: false,
	});
}

it("opens the catalog-defined stable CLI documentation directly from /docs", async () => {
	const router = routerAt("/docs/?from=navigation#where-to-go-next");
	await router.load();
	expect(router.state.location.pathname).toBe(`/docs/cli/${editions.cli.default}`);
	expect(router.state.location.searchStr).toBe("?from=navigation");
	expect(router.state.location.hash).toBe("where-to-go-next");
	expect(router.state.matches.at(-1)?.loaderData).toBe(`cli/${editions.cli.default}`);
});

it.each(["run-the-command-itself", "present-the-command-surface"])(
	"redirects direct legacy entry #%s to its owning CLI page",
	async (hash) => {
		const router = routerAt(`/docs/api?from=bookmark#${hash}`);
		await router.load();
		expect(router.state.location.pathname).toBe("/docs/cli/0.6.0/integration");
		expect(router.state.location.searchStr).toBe("?from=bookmark");
		expect(router.state.location.hash).toBe(hash);
		expect(router.state.matches.at(-1)?.loaderData).toBe("cli/0.6.0/integration");
	},
);

it.each(["run-the-command-itself", "present-the-command-surface"])(
	"keeps the HTTP entry until the browser supplies fragment #%s",
	async (hash) => {
		const router = routerAt("/docs/api?from=static");
		await router.load();
		expect(router.state.location.pathname).toBe("/docs/api");
		expect(router.state.matches.at(-1)?.loaderData).toBe("core/0.6.0/integration");
		await canonicalizeDocsEntry({ ...router.state.location, hash }, (options) =>
			router.navigate(options),
		);
		expect(router.state.location.pathname).toBe("/docs/cli/0.6.0/integration");
		expect(router.state.location.hash).toBe(hash);
		expect(router.state.location.searchStr).toBe("?from=static");
		expect(router.state.matches.at(-1)?.loaderData).toBe("cli/0.6.0/integration");
	},
);

it("canonicalizes the generic browser entry without a fragment and stops redirecting", async () => {
	const router = routerAt("/docs/api");
	await router.load();
	await canonicalizeDocsEntry(router.state.location, (options) => router.navigate(options));
	expect(router.state.location.pathname).toBe("/docs/core/0.6.0/integration");
	expect(
		canonicalizeDocsEntry(router.state.location, (options) => router.navigate(options)),
	).toBeUndefined();
});

it("keeps a core-owned section on the core integration page", async () => {
	const router = routerAt("/docs/api?from=bookmark#follow-the-progress");
	await router.load();
	expect(router.state.location.pathname).toBe("/docs/core/0.6.0/integration");
	expect(router.state.location.hash).toBe("follow-the-progress");
	expect(router.state.matches.at(-1)?.loaderData).toBe("core/0.6.0/integration");
});
