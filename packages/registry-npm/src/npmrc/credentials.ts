/**
 * Credential resolution, using npm's "nerf dart" prefix matching.
 *
 * This is what makes the tool usable against a corporate registry without
 * re-entering configuration that already exists on the machine.
 */
import * as Encoding from "effect/Encoding";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import { normalizeRegistry } from "./registry.js";
import type { Credentials, NpmrcConfig } from "./types.js";

/**
 * Turns a registry URL into npm's credential key prefix — the "nerf dart".
 *
 * `https://artifactory.corp/api/npm/npm-remote/` becomes
 * `//artifactory.corp/api/npm/npm-remote/`.
 */
export const nerfDart = (registry: string): string => {
	const url = new URL(normalizeRegistry(registry));
	const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
	return `//${url.host}${path}`;
};

/**
 * Every credential key to try, most specific first.
 *
 * npm allows credentials to be configured against a path prefix, so a token
 * set on `//host/` covers `//host/api/npm/repo/`. Walking the path outwards is
 * what implements that.
 */
export const credentialKeys = (registry: string): ReadonlyArray<string> => {
	const base = nerfDart(registry);
	const url = new URL(normalizeRegistry(registry));
	const segments = url.pathname.split("/").filter((segment) => segment.length > 0);

	const keys: Array<string> = [base];
	for (let index = segments.length - 1; index >= 0; index--) {
		keys.push(`//${url.host}/${segments.slice(0, index).join("/")}${index === 0 ? "" : "/"}`);
	}
	// Deduplicate while preserving order — short paths produce repeats.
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
			// npm stores `_password` base64-encoded; the wire format is
			// base64(user:password), so it has to be decoded before re-encoding.
			//
			// A `_password` that is not valid base64 is malformed configuration, and
			// the old `Buffer.from` silently produced mojibake for it — that is, an
			// `Authorization` header built from garbage, which a registry rejects
			// with a 401 that points nowhere near the actual problem. Skipping the
			// key instead lets a broader one further along still match.
			const decoded = Encoding.decodeBase64String(password);
			if (Result.isFailure(decoded)) continue;

			return {
				_tag: "Basic",
				encoded: secret(Encoding.encodeBase64(`${username}:${decoded.success}`)),
			};
		}
	}

	return { _tag: "None" };
};

const secret = (value: string): Redacted.Redacted<string> =>
	Redacted.make(value, { label: "npmrc credential" });

/**
 * Renders credentials as an `Authorization` header value, if any.
 *
 * Stays `Redacted` on the way out: the caller unwraps it at the exact point it
 * becomes a header, and from there Effect's own `Headers` redaction takes over
 * — `authorization` is in its default redacted-name list, so the value does not
 * reappear in logs or traces.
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
