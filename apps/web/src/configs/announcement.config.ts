/** A calendar date, `YYYY-MM-DD`, read in the visitor's time zone. */
type CalendarDate = `${number}-${number}-${number}`;

export type Announcement = {
	/** Names the announcement. With `startDate`, it decides whether a dismissal still applies. */
	readonly slug: string;
	/** The first day it shows. */
	readonly startDate: CalendarDate;
	/** The last day it shows. Absent, it runs until it is removed. */
	readonly endDate?: CalendarDate;
	/** One sentence on what to try. */
	readonly description: string;
	readonly destination: {
		/** An absolute `https:` URL. */
		readonly href: string;
		readonly label: string;
		/**
		 * Set once the URL has been opened signed out and shows what the
		 * description promises. The announcement stays hidden until then.
		 */
		readonly isVerified: boolean;
	};
};

/**
 * The one production announcement, or none. Shown only on deployments that are
 * not previews, and only between its dates.
 */
export const announcement: Announcement | undefined = undefined;
