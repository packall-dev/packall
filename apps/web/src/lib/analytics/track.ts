import { analyticsConfig } from "@/configs/analytics.config";

/** Counts an event, or does nothing when the tracker is absent or blocked. */
export function track(event: string, data?: umami.EventData) {
	if (!analyticsConfig.enabled) return;

	// Typed as always there. A deployment without a website ID never loads it, and a browser can
	// block it.
	const tracker: umami.umami | undefined = globalThis.umami;
	if (tracker === undefined) return;

	void (data === undefined ? tracker.track(event) : tracker.track(event, data));
}
