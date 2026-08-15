/**
 * `docs` — what the documentation pages can reach for beyond ordinary MDX.
 *
 * The MDX surface itself, and the one component it adds to Fumadocs' defaults:
 * `Flags` exists so the option reference is read out of the CLI rather than
 * written a second time beside it.
 */

export { Flags } from "./flags.js";
export { getMDXComponents, useMDXComponents } from "./mdx-components.js";
