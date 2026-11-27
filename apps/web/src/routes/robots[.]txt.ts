import { createFileRoute } from "@tanstack/react-router";

import { robotsTxt } from "@/features/discovery";
import { absoluteUrl } from "@/lib/seo";

export const Route = createFileRoute("/robots.txt")({
	server: {
		handlers: {
			GET: () =>
				new Response(robotsTxt(absoluteUrl("/sitemap.xml")), {
					headers: { "Content-Type": "text/plain; charset=utf-8" },
				}),
		},
	},
});
