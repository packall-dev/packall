import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vitest";

import {
	authorizationHeader,
	credentialKeys,
	credentialsFor,
	nerfDart,
} from "../src/npmrc/credentials.js";
import { mergeNpmrc, parseNpmrc } from "../src/npmrc/parse.js";
import { defaultRegistry, normalizeRegistry, registryForPackage } from "../src/npmrc/registry.js";
import type { Credentials } from "../src/npmrc/types.js";

/**
 * The header a set of credentials produces, unwrapped.
 *
 * Assertions go through this rather than reaching into the credential shape,
 * because the header is the only thing that is ever observable — everything
 * upstream of it is deliberately `Redacted`.
 */
const header = (credentials: Credentials): string | undefined => {
	const value = authorizationHeader(credentials);
	return value === undefined ? undefined : Redacted.value(value);
};

describe("parseNpmrc", () => {
	it("parses key=value pairs", () => {
		const config = parseNpmrc("registry=https://example.com/\nsomething=else", {});
		expect(config.entries.get("registry")).toBe("https://example.com/");
	});

	it("ignores comments, blank lines and section headers", () => {
		const config = parseNpmrc(
			["# a comment", "; another", "", "[section]", "registry=https://example.com/"].join(
				"\n",
			),
			{},
		);
		expect(config.entries.size).toBe(1);
	});

	it("strips surrounding quotes", () => {
		expect(parseNpmrc(`token="abc123"`, {}).entries.get("token")).toBe("abc123");
		expect(parseNpmrc(`token='abc123'`, {}).entries.get("token")).toBe("abc123");
	});

	it("expands ${VAR} from the environment", () => {
		const config = parseNpmrc("//host/:_authToken=${MY_TOKEN}", { MY_TOKEN: "secret" });
		expect(config.entries.get("//host/:_authToken")).toBe("secret");
	});

	// A repo-committed .npmrc routinely references a CI-only variable. Erroring
	// here would break `npmb --help` on a laptop.
	it("expands an unset variable to empty rather than failing", () => {
		const config = parseNpmrc("//host/:_authToken=${NOPE}", {});
		expect(config.entries.get("//host/:_authToken")).toBe("");
	});

	it("keeps values containing = intact", () => {
		expect(parseNpmrc("//host/:_auth=abc=def==", {}).entries.get("//host/:_auth")).toBe(
			"abc=def==",
		);
	});

	// npm's array keys accumulate: each `ca[]` line is another certificate, not a
	// correction of the one above it. Last-wins would silently drop an
	// intermediate CA and fail the handshake somewhere far from the cause.
	it("accumulates repeated array keys", () => {
		expect(parseNpmrc("ca[]=first\nca[]=second", {}).entries.get("ca[]")).toBe("first\nsecond");
	});

	// Only for the `[]` form. A plain key repeated is somebody correcting
	// themselves, and npm reads the last one.
	it("still lets a repeated plain key win", () => {
		expect(
			parseNpmrc("registry=https://a/\nregistry=https://b/", {}).entries.get("registry"),
		).toBe("https://b/");
	});
});

describe("mergeNpmrc", () => {
	it("gives precedence to the first config", () => {
		const merged = mergeNpmrc(
			parseNpmrc("registry=https://project/", {}),
			parseNpmrc("registry=https://user/\nother=x", {}),
		);
		expect(merged.entries.get("registry")).toBe("https://project/");
		expect(merged.entries.get("other")).toBe("x");
	});
});

describe("registry selection", () => {
	it("normalises to exactly one trailing slash", () => {
		expect(normalizeRegistry("https://a.com")).toBe("https://a.com/");
		expect(normalizeRegistry("https://a.com///")).toBe("https://a.com/");
	});

	it("falls back to the public registry", () => {
		expect(defaultRegistry(parseNpmrc("", {}))).toBe("https://registry.npmjs.org/");
	});

	// The reason a single run can pull @acme/* internally and the rest publicly.
	it("honours a per-scope registry", () => {
		const config = parseNpmrc(
			[
				"registry=https://public.example/",
				"@acme:registry=https://artifactory.corp/api/npm/local/",
			].join("\n"),
			{},
		);
		expect(registryForPackage(config, "@acme/thing")).toBe(
			"https://artifactory.corp/api/npm/local/",
		);
		expect(registryForPackage(config, "lodash")).toBe("https://public.example/");
		expect(registryForPackage(config, "@other/thing")).toBe("https://public.example/");
	});
});

describe("credentials", () => {
	it("builds npm's nerf dart", () => {
		expect(nerfDart("https://artifactory.corp/api/npm/npm-remote/")).toBe(
			"//artifactory.corp/api/npm/npm-remote/",
		);
		expect(nerfDart("https://registry.npmjs.org")).toBe("//registry.npmjs.org/");
	});

	// npm lets a token set on a shorter path prefix cover deeper paths.
	it("walks the path outwards, most specific first", () => {
		expect(credentialKeys("https://host.corp/api/npm/repo/")).toEqual([
			"//host.corp/api/npm/repo/",
			"//host.corp/api/npm/",
			"//host.corp/api/",
			"//host.corp/",
		]);
	});

	it("finds a bearer token", () => {
		const config = parseNpmrc("//host.corp/api/npm/repo/:_authToken=tok", {});
		expect(header(credentialsFor(config, "https://host.corp/api/npm/repo/"))).toBe(
			"Bearer tok",
		);
	});

	it("finds a token configured on a parent path", () => {
		const config = parseNpmrc("//host.corp/:_authToken=tok", {});
		expect(header(credentialsFor(config, "https://host.corp/api/npm/repo/"))).toBe(
			"Bearer tok",
		);
	});

	it("prefers the most specific token", () => {
		const config = parseNpmrc(
			["//host.corp/:_authToken=broad", "//host.corp/api/npm/repo/:_authToken=narrow"].join(
				"\n",
			),
			{},
		);
		expect(header(credentialsFor(config, "https://host.corp/api/npm/repo/"))).toBe(
			"Bearer narrow",
		);
	});

	it("finds pre-encoded basic auth", () => {
		const config = parseNpmrc("//host.corp/:_auth=dXNlcjpwYXNz", {});
		expect(header(credentialsFor(config, "https://host.corp/"))).toBe("Basic dXNlcjpwYXNz");
	});

	// npm stores `_password` base64-encoded, so it must be decoded before the
	// `user:password` pair is encoded for the wire.
	it("assembles basic auth from username and _password", () => {
		const password = Buffer.from("pass", "utf8").toString("base64");
		const config = parseNpmrc(
			[`//host.corp/:username=user`, `//host.corp/:_password=${password}`].join("\n"),
			{},
		);
		const credentials = credentialsFor(config, "https://host.corp/");
		expect(credentials._tag).toBe("Basic");
		expect(header(credentials)).toBe(
			`Basic ${Buffer.from("user:pass", "utf8").toString("base64")}`,
		);
	});

	// Malformed configuration. The old `Buffer.from` decoded this to mojibake and
	// built an `Authorization` header out of garbage, which a registry rejects
	// with a 401 pointing nowhere near the actual problem. Skipping the key lets a
	// broader one further along still match.
	it("skips a _password that is not valid base64", () => {
		const config = parseNpmrc(
			["//host.corp/:username=user", "//host.corp/:_password=not!base64!"].join("\n"),
			{},
		);
		expect(credentialsFor(config, "https://host.corp/")).toEqual({ _tag: "None" });
	});

	// The point of `Redacted`: an accidental log, a serialized error or a
	// crash-reporter breadcrumb must not carry somebody's registry token.
	it("keeps the secret out of strings and JSON", () => {
		const config = parseNpmrc("//host.corp/:_authToken=super-secret", {});
		const credentials = credentialsFor(config, "https://host.corp/");

		expect(JSON.stringify(credentials)).not.toContain("super-secret");
		expect(String(authorizationHeader(credentials))).not.toContain("super-secret");

		// ...and is still there when it is actually needed.
		expect(header(credentials)).toBe("Bearer super-secret");
	});

	it("returns None when nothing matches", () => {
		const config = parseNpmrc("//other.corp/:_authToken=tok", {});
		expect(credentialsFor(config, "https://host.corp/")).toEqual({ _tag: "None" });
		expect(authorizationHeader({ _tag: "None" })).toBeUndefined();
	});

	it("ignores an empty token, so an unexpanded CI variable does not send `Bearer `", () => {
		const config = parseNpmrc("//host.corp/:_authToken=${UNSET}", {});
		expect(credentialsFor(config, "https://host.corp/")).toEqual({ _tag: "None" });
	});
});
