import { useSyncExternalStore } from "react";

import type { Announcement } from "@/configs/announcement.config";
import { announcement as configured } from "@/configs/announcement.config";
import { deploymentConfig } from "@/configs/deployment.config";
import { announcementKey, calendarDate, isAnnouncementActive } from "./announcement";
import { dismiss, isDismissed, subscribe as subscribeToDismissals } from "./dismissals";
import { subscribeToToday } from "./today";

/** Hidden in prerendered HTML, because the date and the dismissal belong to the visitor. */
const hiddenOnServer = () => false;

/**
 * Checks again after a dismissal in any tab, at local midnight, and when the
 * tab becomes visible, so a page left open follows the start and end dates.
 */
export const announcementVisibility = (announcement: Announcement) => {
	const key = announcementKey(announcement);
	return {
		subscribe: (listener: () => void) => {
			const stopDismissals = subscribeToDismissals(listener);
			const stopToday = subscribeToToday(listener);
			return () => {
				stopDismissals();
				stopToday();
			};
		},
		getSnapshot: () =>
			isAnnouncementActive(announcement, calendarDate(new Date())) && !isDismissed(key),
	};
};

const candidate =
	configured && deploymentConfig.previewChannel === undefined ? configured : undefined;

const visibility = candidate ? announcementVisibility(candidate) : undefined;

const neverShowing = { subscribe: () => () => undefined, getSnapshot: () => false };

/**
 * `undefined` on a preview deployment, outside the announcement's dates, before
 * hydration and after a dismissal.
 */
export function useAnnouncement():
	| { announcement: Announcement; onDismiss: () => void }
	| undefined {
	const { subscribe, getSnapshot } = visibility ?? neverShowing;
	const isShowing = useSyncExternalStore(subscribe, getSnapshot, hiddenOnServer);

	if (!candidate || !isShowing) return undefined;

	return { announcement: candidate, onDismiss: () => dismiss(announcementKey(candidate)) };
}
