import type { KnipConfig } from "knip";

import { web } from "./apps/web/knip.config.ts";

// Knip reads one config for the whole repository, so a workspace's settings
// live next to that workspace and are placed under its path here.
const config: KnipConfig = {
	workspaces: {
		"apps/web": web,
		"packages/core": {
			ignoreIssues: {
				// `perSpecArchiveName` is public API, named for the layout it serves;
				// it is `flatName` under that name.
				"src/layout.ts": ["duplicates"],
			},
		},
	},
};

export default config;
