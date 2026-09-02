import { appConfig } from "@/configs/app.config";

export const LINK_PREVIEWS_PATH = "/link-previews";

type Options = {
	title: string;
	description: string;
	path: string;
	image: string;
	imageAlt: string;
};

const siteUrl: string = import.meta.env.VITE_SITE_URL;

export function seo(options: Options) {
	const { title, description, path, image, imageAlt } = options;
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
		],
		links: [{ rel: "canonical", href: url }],
	};
}

function absoluteUrl(path: string) {
	return siteUrl ? new URL(path, siteUrl).href : path;
}
