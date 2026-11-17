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

	// Rendered in the document rather than returned from a route's `head`,
	// which replaced the element on every navigation. Each replacement ran the
	// tracker again, and each copy counted every page view after it. `async` is
	// what makes React keep one copy of a script and never re-run it.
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
