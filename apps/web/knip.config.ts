import type { WorkspaceProjectConfig } from "knip";

export const web = {
	ignoreIssues: {
		// Vendored shadcn output exports its variants and primitives whether or
		// not this app imports them; trimming them would be reverted by the next
		// `shadcn add`.
		"src/ui/components/**": ["exports"],
	},
} satisfies WorkspaceProjectConfig;
