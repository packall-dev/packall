import { rootRouteId } from "@tanstack/react-router";
import type { AnyRoute } from "@tanstack/react-router";

/**
 * The root of the route tree `route` belongs to. The router links each route to its parent when
 * it builds the tree, so call this once a router exists, such as inside a request handler.
 */
export function rootOf(route: AnyRoute): AnyRoute {
	let current = route;
	while (current.id !== rootRouteId && current.parentRoute) current = current.parentRoute;
	return current;
}
