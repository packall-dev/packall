import type { ValueOf } from "@packall/core";

/** How a download reached the browser: files one by one, or packed into a ZIP. */
export const DownloadKind = {
	File: "file",
	Zip: "zip",
} as const;

export type DownloadKind = ValueOf<typeof DownloadKind>;
