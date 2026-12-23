import * as Base64 from "effect/encoding/Base64";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import { normalizeRegistry } from "./registry.js";
import type { Credentials, NpmrcConfig } from "./types.js";

/**
 * npm's credential key prefix for a registry: `https://artifactory.corp/api/npm/npm-remote/`
 * becomes `//artifactory.corp/api/npm/npm-remote/`.
 */
export const nerfDart = (registry: string): string => {
	const url = new URL(normalizeRegistry(registry));
	const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
	return `//${url.host}${path}`;
};

/**
 * Every credential key to try, most specific first. npm lets a token set on `//host/` cover
 * `//host/api/npm/repo/`.
 */
export const credentialKeys = (registry: string): ReadonlyArray<string> => {
	const base = nerfDart(registry);
	const url = new URL(normalizeRegistry(registry));
	const segments = url.pathname.split("/").filter((segment) => segment.length > 0);

	const keys: Array<string> = [base];
	for (let index = segments.length - 1; index >= 0; index--) {
		keys.push(`//${url.host}/${segments.slice(0, index).join("/")}${index === 0 ? "" : "/"}`);
	}
	return [...new Set(keys)];
};

/**
 * Resolves credentials for a registry.
 *
 * Precedence follows npm: `_authToken` (bearer), then `_auth` (pre-encoded
 * basic), then `username` + `_password` (base64-encoded password).
 */
export const credentialsFor = (config: NpmrcConfig, registry: string): Credentials => {
	for (const key of credentialKeys(registry)) {
		const token = config.entries.get(`${key}:_authToken`);
		if (token !== undefined && token.length > 0) {
			return { _tag: "Bearer", token: secret(token) };
		}

		const auth = config.entries.get(`${key}:_auth`);
		if (auth !== undefined && auth.length > 0) {
			return { _tag: "Basic", encoded: secret(auth) };
		}

		const username = config.entries.get(`${key}:username`);
		const password = config.entries.get(`${key}:_password`);
		if (
			username !== undefined &&
			username.length > 0 &&
			password !== undefined &&
			password.length > 0
		) {
			// npm stores `_password` base64-encoded, and the header needs base64(user:password). A
			// `_password` that is not valid base64 would build an unusable header and a misleading
			// 401, so the key is skipped and a broader one can still match.
			const decoded = Base64.decodeString(password);
			if (Result.isFailure(decoded)) continue;

			return {
				_tag: "Basic",
				encoded: secret(Base64.encode(`${username}:${decoded.success}`)),
			};
		}
	}

	return { _tag: "None" };
};

const secret = (value: string): Redacted.Redacted<string> =>
	Redacted.make(value, { label: "npmrc credential" });

/**
 * Renders credentials as an `Authorization` header value, if any. It stays `Redacted` until the
 * caller sets the header, where Effect's `Headers` redaction takes over.
 */
export const authorizationHeader = (
	credentials: Credentials,
): Redacted.Redacted<string> | undefined => {
	switch (credentials._tag) {
		case "Bearer":
			return Redacted.make(`Bearer ${Redacted.value(credentials.token)}`);
		case "Basic":
			return Redacted.make(`Basic ${Redacted.value(credentials.encoded)}`);
		case "None":
			return undefined;
	}
};
