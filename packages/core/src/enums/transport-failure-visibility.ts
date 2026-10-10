import type { ValueOf } from "../types/value-of.js";

/** How much information survives when an HTTP request rejects before yielding a response. */
export const TransportFailureVisibility = {
	/** A rejection identifies a connection-level failure. */
	Detailed: "detailed",
	/** A rejection may hide an HTTP response. */
	Opaque: "opaque",
} as const;

export type TransportFailureVisibility = ValueOf<typeof TransportFailureVisibility>;
