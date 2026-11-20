import { analyticsConfig } from "@/configs/analytics.config";

/** Counts an event, or does nothing when the tracker is absent or blocked. */
export function track(event: string, data?: umami.EventData) {
	if (!analyticsConfig.enabled) return;

	// Typed as always there, and it is not: a deployment without a website ID
	// never loads it, and neither does a browser that blocks it.
	const tracker: umami.umami | undefined = globalThis.umami;
	if (tracker === undefined) return;

	// Nothing waits on a count, and a failed one has nowhere to be reported.
	void (data === undefined ? tracker.track(event) : tracker.track(event, data));
}
