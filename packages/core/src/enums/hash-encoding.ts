import type { ValueOf } from "../types/value-of.js";

/** How a published checksum writes its digest. */
export const HashEncoding = {
	Base64: "base64",
	Hex: "hex",
} as const;

export type HashEncoding = ValueOf<typeof HashEncoding>;
