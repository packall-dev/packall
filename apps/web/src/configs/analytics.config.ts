const websiteId: string | undefined = import.meta.env.VITE_UMAMI_WEBSITE_ID;

const tag: string = import.meta.env.VITE_ANALYTICS_TAG;

export const analyticsConfig = {
	websiteId,
	enabled: import.meta.env.VITE_ANALYTICS_ENABLED === true,
	tag,
	scriptSrc: "https://cloud.umami.is/script.js",
} as const;
