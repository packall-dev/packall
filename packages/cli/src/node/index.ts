/**
 * `@packall/cli/node` — the Node layers for the command.
 *
 * The command itself is platform-neutral: it reaches the outside world only
 * through services, so importing `@packall/cli` pulls in no `node:` module and
 * no `process`. This entry point is the Node half, and the browser supplies its
 * own — which is the whole of the difference between running `packall` in a
 * terminal and running the identical command in a page.
 *
 * This is the entry point's whole public API.
 */

export { layerNpmrc } from "./npmrc.js";
export { layerTransport } from "./transport.js";
export { layerTty } from "./tty.js";
