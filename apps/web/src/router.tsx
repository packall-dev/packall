import { createRouter } from "@tanstack/react-router";

import { stringifySearch } from "./lib/router";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
	return createRouter({
		routeTree,
		scrollRestoration: true,
		// Reading is the router's own: its parser already collects a repeated key
		// into a list, and what it guesses about types is undone by the schema at
		// the route. Writing is replaced, because a share link is a command and
		// has to read like one — `URLSearchParams.set` cannot repeat a key, and
		// escapes the punctuation a package spec is made of. See `lib/router/search.ts`.
		stringifySearch,
	});
}

declare module "@tanstack/react-router" {
	// oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
	interface StaticDataRouteOption {
		/** `false` keeps a page that renders out of `/sitemap.xml`. */
		sitemap?: false;
	}
}
