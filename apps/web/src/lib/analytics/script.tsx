import { analyticsConfig } from "@/configs/analytics.config";

/**
 * Umami's tracker, set to send a page's path and nothing after it, or nothing
 * at all when this deployment has no website ID.
 *
 * The query and the fragment are stripped from every URL it sends, the
 * referrer included, because on `/run` the query is the whole command.
 */
export function AnalyticsScript() {
	const { websiteId, tag, scriptSrc } = analyticsConfig;
	if (!analyticsConfig.enabled || !websiteId) return null;

	// Rendered in the document rather than returned from a route's `head`, which replaces the
	// element on every navigation, runs the tracker again and counts each page view more than once.
	// `async` makes React keep one copy and never re-run it.
	return (
		<script
			async
			data-do-not-track={"true"}
			data-exclude-hash={"true"}
			data-exclude-search={"true"}
			data-tag={tag}
			data-website-id={websiteId}
			src={scriptSrc}
		/>
	);
}
