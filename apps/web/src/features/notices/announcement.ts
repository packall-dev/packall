import type { Announcement } from "@/configs/announcement.config";

/**
 * Uses only the start date and slug, so a copy edit keeps the dismissal and a
 * new date or slug shows the announcement again.
 */
export const announcementKey = (announcement: Announcement): string =>
	`announcement:${announcement.startDate}-${announcement.slug}`;

/** `YYYY-MM-DD` in the visitor's time zone. */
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
 * True from `startDate` through `endDate`, and only for a verified `https:`
 * destination.
 */
export const isAnnouncementActive = (announcement: Announcement, today: string): boolean => {
	const { startDate, endDate, destination } = announcement;
	if (!destination.isVerified || !isHttpsUrl(destination.href)) return false;
	if (today < startDate) return false;
	return endDate === undefined || today <= endDate;
};
