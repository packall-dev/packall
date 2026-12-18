const organization = "github.com/packall-dev";
const repository = `${organization}/packall`;

export const appConfig = {
	name: "packall",
	/** The production origin, which canonical URLs fall back to when a build names no other. */
	url: "https://packall.vercel.app",
	description:
		"Bundle npm packages and their complete dependency closure into tarballs for offline and air-gapped networks.",
	source: {
		/** The repository's address without the scheme, for display. */
		name: repository,
		url: `https://${repository}`,
		group: `https://${organization}`,
	},
	npm: {
		url: "https://www.npmjs.com/package/@packall/cli",
	},
} as const;
