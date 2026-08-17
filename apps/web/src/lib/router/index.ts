/**
 * `router` — the coupling to TanStack Router that is not a route.
 *
 * One thing so far: the query string, in both directions. `stringifySearch` is
 * handed to `createRouter` and so applies to every navigation in the app;
 * everything else here is for the code that has to read a URL as a command.
 * `SearchValuesSchema` stays inside, because undoing the router's type guess is
 * how `toSearchValues` is built rather than something a caller composes with.
 */

export type { SearchValues } from "./search.js";
export { stringifySearch, toQueryString, toSearchValues } from "./search.js";
