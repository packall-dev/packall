/**
 * `runner` — running `packall` in the page.
 *
 * The docs embed it to make every example executable, and the builder is it
 * with controls attached. One implementation, so an example in the
 * documentation and a command composed in the builder cannot behave
 * differently.
 */

export { Builder } from "./builder.js";
// The URL side of the same feature. A route cannot wire the builder up without
// them — it reads the command out of the search on the way in and writes it
// back on every change — so they are public surface, not internals.
export { fromSearch, toSearch, validateSearch } from "./share.js";
export { CommandTerminal } from "./terminal.js";
