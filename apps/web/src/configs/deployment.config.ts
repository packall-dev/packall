import { appConfig } from "./app.config";

// Not environment variables anybody sets: `vite.config.ts` defines both from
// `previewDeployment`.
const channel: string = import.meta.env.VITE_PREVIEW_CHANNEL;
const revision: string = import.meta.env.VITE_PREVIEW_REVISION;

/** A preview channel. Absent on production and on any build off Vercel. */
export type PreviewChannel = "next" | "preview";

const previewChannel: PreviewChannel | undefined =
	channel === "next" || channel === "preview" ? channel : undefined;

export const deploymentConfig = {
	previewChannel,
	/** The full commit SHA of a preview, or empty. */
	revision,
	/** Where a preview sends people back to: the stable site's home page. */
	stableUrl: `${appConfig.url}/`,
} as const;

/** A SHA cut to the seven characters GitLab shows. */
export const shortRevision = (sha: string): string => sha.slice(0, 7);
