export const appConfig = {
	name: "packall",
	/** The production origin, which canonical URLs fall back to when a build names no other. */
	url: "https://packall.vercel.app",
	description:
		"Bundle npm packages and their complete dependency closure into tarballs for offline and air-gapped networks.",
	source: {
		url: "https://github.com/packall-dev/packall",
		group: "https://github.com/packall-dev",
	},
	npm: {
		url: "https://www.npmjs.com/package/@packall/cli",
	},
} as const;
