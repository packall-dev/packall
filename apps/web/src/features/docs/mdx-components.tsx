import { File, Files, Folder } from "fumadocs-ui/components/files";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";

import { Flags } from "./flags.js";
import { NewIssueLink } from "./new-issue-link.js";

function getMDXComponents(components?: MDXComponents) {
	return {
		...defaultMdxComponents,
		File,
		Files,
		Flags,
		Folder,
		NewIssueLink,
		...components,
	} satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
	type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
