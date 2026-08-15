import type * as Redacted from "effect/Redacted";

/** A parsed `.npmrc`, flattened to key/value pairs in precedence order. */
export type NpmrcConfig = {
	readonly entries: ReadonlyMap<string, string>;
};

/**
 * Credentials for one registry.
 *
 * The secrets are `Redacted`, so an accidental `console.log`, a serialized
 * error, or a state object captured by a crash reporter prints `<redacted>`
 * rather than somebody's registry token. They are unwrapped exactly once, at
 * the point the `Authorization` header is built.
 */
export type Credentials =
	| { readonly _tag: "Bearer"; readonly token: Redacted.Redacted<string> }
	| { readonly _tag: "Basic"; readonly encoded: Redacted.Redacted<string> }
	| { readonly _tag: "None" };
