import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";

import type { ComponentProps } from "react";

import { Flags } from "./flags.js";
import { NewIssueLink } from "./new-issue-link.js";
import { editionLink } from "./versions";

function getMDXComponents(components?: MDXComponents, path = "/docs") {
	return {
		...defaultMdxComponents,
		a: (props: ComponentProps<"a">) => (
			<defaultMdxComponents.a
				{...props}
				href={props.href ? editionLink(props.href, path) : props.href}
			/>
		),
		Card: (props: ComponentProps<typeof defaultMdxComponents.Card>) => (
			<defaultMdxComponents.Card
				{...props}
				href={props.href ? editionLink(props.href, path) : props.href}
			/>
		),
		Flags,
		NewIssueLink,
		...components,
	} satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
	type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
