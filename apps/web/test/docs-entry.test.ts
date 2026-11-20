import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";
import { expect, it } from "vitest";

import { canonicalizeDocsEntry, docsEntrySlugs } from "../src/features/docs/entry";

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
		loader: ({ location }) => docsEntrySlugs(location, sampleDefaults).join("/"),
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

it("redirects bare package entry and shared changelog aliases cleanly", async () => {
	const cliRouter = routerAt("/docs/cli?from=nav");
	await cliRouter.load();
	expect(cliRouter.state.location.pathname).toBe("/docs/cli/versions/1.7.0");
	expect(cliRouter.state.location.searchStr).toBe("?from=nav");
	expect(cliRouter.state.matches.at(-1)?.loaderData).toBe("cli/versions/1.7.0");

	const changelogAliasRouter = routerAt("/docs/changelog/web#044");
	await changelogAliasRouter.load();
	expect(changelogAliasRouter.state.location.pathname).toBe("/docs/changelog");
	expect(changelogAliasRouter.state.location.hash).toBe("044");

	const sharedChangelogRouter = routerAt("/docs/cli/changelog#170");
	await sharedChangelogRouter.load();
	expect(sharedChangelogRouter.state.location.pathname).toBe("/docs/cli/changelog");
	expect(sharedChangelogRouter.state.matches.at(-1)?.loaderData).toBe("cli/changelog");
});

it.each(["run-the-command-itself", "present-the-command-surface"])(
	"redirects direct legacy entry #%s to its owning CLI page",
	async (hash) => {
		const router = routerAt(`/docs/api?from=bookmark#${hash}`);
		await router.load();
		expect(router.state.location.pathname).toBe("/docs/cli/versions/1.7.0/integration");
		expect(router.state.location.searchStr).toBe("?from=bookmark");
		expect(router.state.location.hash).toBe(hash);
		expect(router.state.matches.at(-1)?.loaderData).toBe("cli/versions/1.7.0/integration");
	},
);

it.each(["run-the-command-itself", "present-the-command-surface"])(
	"keeps the HTTP entry until the browser supplies fragment #%s",
	async (hash) => {
		const router = routerAt("/docs/api?from=static");
		await router.load();
		expect(router.state.location.pathname).toBe("/docs/api");
		expect(router.state.matches.at(-1)?.loaderData).toBe("core/versions/2.4.1/integration");
		await canonicalizeDocsEntry(
			{ ...router.state.location, hash },
			(options) => router.navigate(options),
			sampleDefaults,
		);
		expect(router.state.location.pathname).toBe("/docs/cli/versions/1.7.0/integration");
		expect(router.state.location.hash).toBe(hash);
		expect(router.state.location.searchStr).toBe("?from=static");
		expect(router.state.matches.at(-1)?.loaderData).toBe("cli/versions/1.7.0/integration");
	},
);

it("canonicalizes the generic browser entry without a fragment and stops redirecting", async () => {
	const router = routerAt("/docs/api");
	await router.load();
	await canonicalizeDocsEntry(
		router.state.location,
		(options) => router.navigate(options),
		sampleDefaults,
	);
	expect(router.state.location.pathname).toBe("/docs/core/versions/2.4.1/integration");
	expect(
		canonicalizeDocsEntry(
			router.state.location,
			(options) => router.navigate(options),
			sampleDefaults,
		),
	).toBeUndefined();
});

it("keeps a core-owned section on the core integration page", async () => {
	const router = routerAt("/docs/api?from=bookmark#follow-the-progress");
	await router.load();
	expect(router.state.location.pathname).toBe("/docs/core/versions/2.4.1/integration");
	expect(router.state.location.hash).toBe("follow-the-progress");
	expect(router.state.matches.at(-1)?.loaderData).toBe("core/versions/2.4.1/integration");
});
