/**
 * The links that put an icon on the tab.
 *
 * `VITE_TINTED_ICON_HREF` is not an environment variable anybody sets. It is
 * `define`d in `vite.config.ts` — the tinted favicon's URL outside production,
 * and empty string in it — so the branch below is resolved at build time and only
 * one arm survives into the bundle. The comment there says why the decision
 * cannot be left to env.style's own plugin.
 */
const tintedIconHref: string = import.meta.env.VITE_TINTED_ICON_HREF;

/** Unconditional: the environment tint is a tab-strip cue, not a home screen. */
const appleTouchIcon = { rel: "apple-touch-icon", href: "/apple-touch-icon.png" } as const;

export const iconLinks =
	tintedIconHref === ""
		? [
				// The `.ico` first and typed second, which is the order that survives
				// Safari: it takes the first icon it understands, and it does not
				// understand `image/svg+xml`. Everything else prefers the SVG.
				{ rel: "icon", href: "/favicon.ico", sizes: "48x48" },
				{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
				appleTouchIcon,
			]
		: [
				// Alone, because a browser picks *one* icon out of what is offered and
				// the whole point of this one is that it is the one that gets picked.
				// Offering the untinted `.ico` alongside it is offering a browser the
				// chance to defeat the feature.
				{ rel: "icon", href: tintedIconHref, type: "image/png" },
				appleTouchIcon,
			];
