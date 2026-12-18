/** `YYYY-MM-DD`, compared with the visitor's local date. */
type CalendarDate = `${number}-${number}-${number}`;

export type Announcement = {
	/**
	 * With `startDate`, keys the dismissal. Change either and visitors who
	 * dismissed the announcement see it again.
	 */
	readonly slug: string;
	readonly startDate: CalendarDate;
	/** The last day it shows. Without one, it shows until removed from this file. */
	readonly endDate?: CalendarDate;
	/** One sentence on what to try. */
	readonly description: string;
	readonly destination: {
		/** An absolute `https:` URL, or the announcement stays hidden. */
		readonly href: string;
		readonly label: string;
		/**
		 * Set after opening the URL signed out and checking that it shows what
		 * the description promises. The announcement stays hidden until then.
		 */
		readonly isVerified: boolean;
	};
};

/** Shown between its dates on any build that is not a preview, local builds included. */
export const announcement: Announcement | undefined = undefined;
