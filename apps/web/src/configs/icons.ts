// `vite.config.ts` defines this as the tinted favicon outside production and as empty in it, so
// only one arm of `iconLinks` reaches a bundle.
const tintedIconHref: string = import.meta.env.VITE_TINTED_ICON_HREF;

const appleTouchIcon = { rel: "apple-touch-icon", href: "/apple-touch-icon.png" } as const;

export const iconLinks =
	tintedIconHref === ""
		? [
				// The `.ico` comes first because Safari takes the first icon it understands, and it
				// does not understand `image/svg+xml`. Other browsers prefer the SVG.
				{ rel: "icon", href: "/favicon.ico", sizes: "48x48" },
				{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
				appleTouchIcon,
			]
		: [
				// Alone, because a browser picks one icon out of what is offered and could pick the
				// untinted `.ico`.
				{ rel: "icon", href: tintedIconHref, type: "image/png" },
				appleTouchIcon,
			];
