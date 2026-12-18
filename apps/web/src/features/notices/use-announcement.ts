import { useSyncExternalStore } from "react";

import type { Announcement } from "@/configs/announcement.config";
import { announcement as configured } from "@/configs/announcement.config";
import { deploymentConfig } from "@/configs/deployment.config";
import { announcementKey, calendarDate, isAnnouncementActive } from "./announcement";
import { dismiss, isDismissed, subscribe } from "./dismissals";

/** Hidden in the prerendered HTML: the date and the dismissal are the visitor's. */
const hiddenOnServer = () => false;

/**
 * The configured announcement while it is showing, and a way to dismiss it.
 * `undefined` on a preview deployment, outside its dates, before hydration and
 * once dismissed.
 */
export function useAnnouncement():
	| { announcement: Announcement; onDismiss: () => void }
	| undefined {
	const candidate =
		configured && deploymentConfig.previewChannel === undefined ? configured : undefined;
	const key = candidate ? announcementKey(candidate) : "";

	const isShowing = useSyncExternalStore(
		subscribe,
		() =>
			candidate !== undefined &&
			isAnnouncementActive(candidate, calendarDate(new Date())) &&
			!isDismissed(key),
		hiddenOnServer,
	);

	if (!candidate || !isShowing) return undefined;

	return { announcement: candidate, onDismiss: () => dismiss(key) };
}
