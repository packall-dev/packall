import type { NpmrcConfig } from "./types.js";

/**
 * TLS as a transport needs it: every CA already resolved to PEM text.
 *
 * `ca` is *additional* trust rather than a replacement for the system store,
 * which is what a corporate CA almost always means in practice.
 */
export type TlsSettings = {
	readonly rejectUnauthorized: boolean;
	readonly ca: ReadonlyArray<string>;
};

/** The same settings as configured, with `cafile` still an unread path. */
export type TlsConfig = TlsSettings & {
	readonly caFile: string | undefined;
};

/** Verify against the system store and nothing else — npm's default, and ours. */
export const strictTls: TlsSettings = { rejectUnauthorized: true, ca: [] };

/**
 * Reads the TLS keys out of an `.npmrc`.
 *
 * `strict-ssl` defaults to on: a missing key must never quietly weaken a
 * connection, so only the literal `false` turns verification off.
 */
export const tlsConfigFor = (config: NpmrcConfig): TlsConfig => ({
	rejectUnauthorized: config.entries.get("strict-ssl")?.trim().toLowerCase() !== "false",
	ca: certificateAuthorities(config),
	caFile: nonEmpty(config.entries.get("cafile")),
});

/**
 * The inline `ca` / `ca[]` certificates.
 *
 * npm documents these with the newlines written as `\n`, because an ini file
 * has no multi-line values. That escape is undone *here* rather than in the
 * parser: a token or a password containing a literal backslash-n is not a
 * mistake, and unescaping every value would corrupt it.
 */
const certificateAuthorities = (config: NpmrcConfig): ReadonlyArray<string> =>
	["ca", "ca[]"].flatMap((key) => {
		const value = nonEmpty(config.entries.get(key));
		// `ca=null` is npm's way of saying "the built-in store only". Passing the
		// four characters to a TLS stack as a certificate is not that.
		if (value === undefined || value === "null") return [];
		return value.replace(/\\n/g, "\n");
	});

const nonEmpty = (value: string | undefined): string | undefined =>
	value !== undefined && value.trim().length > 0 ? value.trim() : undefined;
