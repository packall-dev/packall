import { appConfig } from "@/configs/app.config";

export const LINK_PREVIEWS_PATH = "/link-previews";

export const HOME_PREVIEW = {
	image: `${LINK_PREVIEWS_PATH}/home.png?v=2`,
	imageAlt: `${appConfig.name}: Carry packages across an air gap.`,
} as const;

type Options = {
	title: string;
	description: string;
	path: string;
	image: string;
	imageAlt: string;
	/** A schema.org object, written into the page as JSON-LD. */
	structuredData?: Record<string, unknown>;
	/** Linked as the page's `text/markdown` alternate. */
	markdownPath?: string;
};

const siteUrl: string = import.meta.env.VITE_SITE_URL || appConfig.url;

export function seo(options: Options) {
	const { title, description, path, image, imageAlt, structuredData, markdownPath } = options;
	const url = absoluteUrl(path);
	const imageUrl = absoluteUrl(image);

	return {
		meta: [
			{ title },
			{ name: "description", content: description },
			{ property: "og:title", content: title },
			{ property: "og:description", content: description },
			{ property: "og:type", content: "website" },
			{ property: "og:site_name", content: appConfig.name },
			{ property: "og:url", content: url },
			{ property: "og:image", content: imageUrl },
			{ property: "og:image:type", content: "image/png" },
			{ property: "og:image:width", content: "1200" },
			{ property: "og:image:height", content: "630" },
			{ property: "og:image:alt", content: imageAlt },
			{ name: "twitter:card", content: "summary_large_image" },
			{ name: "twitter:title", content: title },
			{ name: "twitter:description", content: description },
			{ name: "twitter:image", content: imageUrl },
			{ name: "twitter:image:alt", content: imageAlt },
			...(structuredData ? [{ "script:ld+json": structuredData }] : []),
		],
		links: [
			{ rel: "canonical", href: url },
			...(markdownPath
				? [{ rel: "alternate", type: "text/markdown", href: absoluteUrl(markdownPath) }]
				: []),
		],
	};
}

/** `path` against the origin this deployment serves its canonical URLs from. */
export function absoluteUrl(path: string) {
	return new URL(path, siteUrl).href;
}
