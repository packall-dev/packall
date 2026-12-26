import type { MouseEvent } from "react";

import { allowFocusUntilBlur } from "@/lib/focus";

type Props = {
	/** The `id` of the page's content, as a fragment. */
	href: string;
};

/** Render it first in the layout, so it is the first Tab stop. */
export function SkipLink(props: Props) {
	const { href } = props;

	function handleClick(event: MouseEvent) {
		// These open the link elsewhere, and focus stays here.
		if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

		const target = document.querySelector<HTMLElement>(href);
		if (!target) return;
		// A fragment can hold a shared scenario. Native navigation would replace it.
		event.preventDefault();
		allowFocusUntilBlur(target);
		target.focus({ preventScroll: true });
		target.scrollIntoView();
	}

	return (
		<a
			className={
				"sr-only rounded-lg bg-terminal-ink text-base font-semibold text-terminal-surface focus:not-sr-only focus:fixed focus:top-6 focus:left-6 focus:z-60 focus:px-3 focus:py-2"
			}
			href={href}
			onClick={handleClick}
		>
			Skip to content
		</a>
	);
}
