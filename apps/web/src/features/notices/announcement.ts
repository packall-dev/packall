import type { Announcement } from "@/configs/announcement.config";

/**
 * The storage key a dismissal is kept under. Built from the start date and the
 * slug only, so a copy edit keeps an announcement dismissed and a new date or
 * slug makes a new one.
 */
export const announcementKey = (announcement: Announcement): string =>
	`announcement:${announcement.startDate}-${announcement.slug}`;

/** `date` as `YYYY-MM-DD` in the visitor's time zone. */
export const calendarDate = (date: Date): string =>
	[
		date.getFullYear(),
		String(date.getMonth() + 1).padStart(2, "0"),
		String(date.getDate()).padStart(2, "0"),
	].join("-");

const isHttpsUrl = (href: string): boolean => {
	try {
		return new URL(href).protocol === "https:";
	} catch {
		return false;
	}
};

/**
 * Whether an announcement shows on `today`: between its dates, both inclusive,
 * and with a destination that has been verified and is an `https:` URL.
 */
export const isAnnouncementActive = (announcement: Announcement, today: string): boolean => {
	const { startDate, endDate, destination } = announcement;
	if (!destination.isVerified || !isHttpsUrl(destination.href)) return false;
	if (today < startDate) return false;
	return endDate === undefined || today <= endDate;
};
