const channel: string | undefined = import.meta.env.VITE_PREVIEW_CHANNEL;

const labelByChannel: Readonly<Record<string, string>> = { next: "Next", preview: "Preview" };

export const previewConfig = {
	/** Names the site build on a preview deployment. Absent on every other build. */
	badge: channel === undefined ? undefined : labelByChannel[channel],
} as const;
