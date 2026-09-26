// Set in Vercel for Production and Preview only. Without it the site loads no
// tracker at all, which is what keeps local runs and tests out of the counts.
const websiteId: string | undefined = import.meta.env.VITE_UMAMI_WEBSITE_ID;

// Not an environment variable anybody sets. `vite.config.ts` defines it from
// the deployment: `production`, or the environment and branch of a preview,
// so every deployment of one branch shares a tag.
const tag: string = import.meta.env.VITE_ANALYTICS_TAG;

export const analyticsConfig = {
	websiteId,
	tag,
	scriptSrc: "https://cloud.umami.is/script.js",
} as const;
