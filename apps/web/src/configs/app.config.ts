export const appConfig = {
	name: "packall",
	/** The production origin, which canonical URLs fall back to when a build names no other. */
	url: "https://packall.vercel.app",
	description:
		"Bundle npm packages and their complete dependency closure into verified tarballs for offline and air-gapped networks.",
	source: {
		url: "https://gitlab.com/yl-packall/packall",
		group: "https://gitlab.com/yl-packall",
	},
	npm: {
		url: "https://www.npmjs.com/package/@packall/cli",
	},
} as const;
