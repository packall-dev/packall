import { createRouter } from "@tanstack/react-router";

import { parseSearch, stringifySearch } from "./lib/router";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
	return createRouter({
		routeTree,
		scrollRestoration: true,
		// A share link is a command, so every value stays text and `?python=3.10` is not the number
		// 3.1. A repeated key and a package spec's punctuation survive writing.
		parseSearch,
		stringifySearch,
	});
}
