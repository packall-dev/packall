/**
 * The components MDX resolves to.
 *
 * Fumadocs' defaults for the ordinary elements, plus `Flags` — the option
 * reference, read straight out of the CLI's descriptors.
 */
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";

import { Flags } from "./flags.js";

export function getMDXComponents(components?: MDXComponents) {
	return {
		...defaultMdxComponents,
		Flags,
		...components,
	} satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
	type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
