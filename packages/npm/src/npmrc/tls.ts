import type { TlsSettings } from "@packall/core";
import type { NpmrcConfig } from "./types.js";

/** The same settings as configured, with `cafile` still an unread path. */
export type TlsConfig = TlsSettings & {
	readonly caFile: string | undefined;
};

/** `strict-ssl` defaults to on, and only the literal `false` turns verification off. */
export const tlsConfigFor = (config: NpmrcConfig): TlsConfig => ({
	rejectUnauthorized: config.entries.get("strict-ssl")?.trim().toLowerCase() !== "false",
	ca: certificateAuthorities(config),
	caFile: nonEmpty(config.entries.get("cafile")),
});

/**
 * The inline `ca` and `ca[]` certificates, whose newlines npm writes as `\n`. That escape
 * is undone here rather than in the parser, where it would corrupt a token or password that holds a
 * literal backslash-n.
 */
const certificateAuthorities = (config: NpmrcConfig): ReadonlyArray<string> =>
	["ca", "ca[]"].flatMap((key) => {
		const value = nonEmpty(config.entries.get(key));
		// `ca=null` is npm's way of saying "the built-in store only".
		if (value === undefined || value === "null") return [];
		return value.replace(/\\n/g, "\n");
	});

const nonEmpty = (value: string | undefined): string | undefined =>
	value !== undefined && value.trim().length > 0 ? value.trim() : undefined;
