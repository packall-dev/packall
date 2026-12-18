import { appConfig } from "./app.config";

// Nobody sets these: `vite.config.ts` defines both from `previewDeployment`.
const channel: string = import.meta.env.VITE_PREVIEW_CHANNEL;
const revision: string = import.meta.env.VITE_PREVIEW_REVISION;

/** Absent on production and on builds outside Vercel. */
export type PreviewChannel = "next" | "preview";

const previewChannel: PreviewChannel | undefined =
	channel === "next" || channel === "preview" ? channel : undefined;

export const deploymentConfig = {
	previewChannel,
	/** The full commit SHA on a preview, otherwise empty. */
	revision,
	/** The production home page. */
	stableUrl: `${appConfig.url}/`,
} as const;

/** The first seven characters, as GitLab shows them. */
export const shortRevision = (sha: string): string => sha.slice(0, 7);
