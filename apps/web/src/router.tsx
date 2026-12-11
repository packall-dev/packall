import { createRouter } from "@tanstack/react-router";

import { parseSearch, stringifySearch } from "./lib/router";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
	return createRouter({
		routeTree,
		scrollRestoration: true,
		// Both halves are ours, because a share link is a command. Reading keeps
		// every value as text, so `?python=3.10` is not the number 3.1. Writing
		// repeats a key and keeps a package spec's punctuation, which
		// `URLSearchParams.set` does not. See `lib/router/search.ts`.
		parseSearch,
		stringifySearch,
	});
}
