import type * as Redacted from "effect/Redacted";

export type NpmrcConfig = {
	readonly entries: ReadonlyMap<string, string>;
};

/**
 * The secrets are `Redacted`, so a log, a serialized error or a crash report prints `<redacted>`.
 * They are unwrapped once, where the `Authorization` header is built.
 */
export type Credentials =
	| { readonly _tag: "Bearer"; readonly token: Redacted.Redacted<string> }
	| { readonly _tag: "Basic"; readonly encoded: Redacted.Redacted<string> }
	| { readonly _tag: "None" };
