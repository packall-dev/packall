type Props = {
	/** The `id` of the page's content, as a fragment. */
	href: string;
};

/** Render it first in the layout, so it is the first Tab stop. */
export function SkipLink(props: Props) {
	const { href } = props;

	function handleClick() {
		const target = document.querySelector<HTMLElement>(href);
		if (!target) return;

		// Focusable only until focus leaves. Left focusable, it would take the focus
		// of every click in the content, and the next Tab would start from its top.
		target.tabIndex = -1;
		target.style.outline = "none";
		target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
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
