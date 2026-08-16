import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { BadArgument, PlatformError } from "effect/PlatformError";
import { describe, expect, it } from "vitest";

import { resolveTls } from "../src/node/tls.js";
import { parseNpmrc } from "../src/npmrc/parse.js";
import { tlsConfigFor } from "../src/npmrc/tls.js";
import { defined } from "./defined.js";

const config = (content: string) => parseNpmrc(content, {});

const PEM = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----";

/**
 * Resolves against a filesystem that holds exactly the files given.
 *
 * A missing file fails the read, which is the case that has to behave: a typo
 * in `cafile` must not be indistinguishable from not setting one.
 */
const resolve = (content: string, files: Record<string, string> = {}) =>
	Effect.runPromise(
		resolveTls(config(content)).pipe(
			Effect.provide(
				FileSystem.layerNoop({
					readFileString: (path: string) => {
						const file = files[path];
						return file === undefined
							? Effect.fail(
									new PlatformError(
										new BadArgument({
											module: "FileSystem",
											method: "readFileString",
											description: `no such file: ${path}`,
										}),
									),
								)
							: Effect.succeed(file);
					},
				}),
			),
		),
	);

describe("tlsConfigFor", () => {
	// The whole point of the feature: `strict-ssl=false` in an .npmrc is what an
	// internal CA usually gets configured with, and reading the registry URL out
	// of the same file while ignoring this line is what made "npm install works
	// but packall does not" possible.
	it("turns verification off for strict-ssl=false", () => {
		expect(tlsConfigFor(config("strict-ssl=false")).rejectUnauthorized).toBe(false);
	});

	it("verifies by default", () => {
		expect(tlsConfigFor(config("registry=https://example.com/")).rejectUnauthorized).toBe(true);
	});

	it("verifies for strict-ssl=true", () => {
		expect(tlsConfigFor(config("strict-ssl=true")).rejectUnauthorized).toBe(true);
	});

	// Verification must never be weakened by a value nobody wrote deliberately.
	// Only the literal `false` turns it off; anything else is left strict.
	it.each(["strict-ssl=", "strict-ssl=0", "strict-ssl=no", "strict-ssl=FALSE "])(
		"leaves verification on for %s unless the value is exactly false",
		(line) => {
			const expected = line.trim().toLowerCase() === "strict-ssl=false";
			expect(tlsConfigFor(config(line)).rejectUnauthorized).toBe(!expected);
		},
	);

	it("reads an inline ca", () => {
		expect(tlsConfigFor(config(`ca="${PEM.replace(/\n/g, "\\n")}"`)).ca).toEqual([PEM]);
	});

	// npm documents `ca` with its newlines written as `\n`, because an ini file
	// has no multi-line values. A PEM handed to a TLS stack with literal
	// backslash-n in it is not a certificate.
	it("undoes npm's \\n escaping", () => {
		expect(defined(tlsConfigFor(config(String.raw`ca=a\nb`)).ca[0])).toBe("a\nb");
	});

	// `ca=null` is npm's way of saying "the built-in store only". Passing those
	// four characters along as a certificate is a handshake failure.
	it("ignores ca=null", () => {
		expect(tlsConfigFor(config("ca=null")).ca).toEqual([]);
	});

	it("ignores an empty ca and cafile", () => {
		const tls = tlsConfigFor(config("ca=\ncafile="));
		expect(tls.ca).toEqual([]);
		expect(tls.caFile).toBeUndefined();
	});

	// Regression: repeated `ca[]` lines used to collapse to the last one, because
	// the parser's map is keyed by name. A dropped intermediate breaks the chain
	// and the error names a certificate, not the line that lost it.
	it("keeps every ca[] entry", () => {
		const tls = tlsConfigFor(config(String.raw`ca[]=first` + "\n" + String.raw`ca[]=second`));
		expect(defined(tls.ca[0])).toBe("first\nsecond");
	});

	it("carries cafile through as a path", () => {
		expect(tlsConfigFor(config("cafile=/etc/ssl/corp.pem")).caFile).toBe("/etc/ssl/corp.pem");
	});
});

describe("resolveTls", () => {
	it("reads the cafile", async () => {
		const resolved = await resolve("cafile=/etc/ssl/corp.pem", { "/etc/ssl/corp.pem": PEM });
		expect(resolved.settings.ca).toEqual([PEM]);
		expect(resolved.warnings).toEqual([]);
	});

	it("keeps strict-ssl alongside a cafile", async () => {
		const resolved = await resolve("strict-ssl=false\ncafile=/corp.pem", { "/corp.pem": PEM });
		expect(resolved.settings.rejectUnauthorized).toBe(false);
		expect(resolved.settings.ca).toEqual([PEM]);
	});

	it("puts the cafile ahead of inline entries", async () => {
		const resolved = await resolve("cafile=/corp.pem\nca=inline", { "/corp.pem": PEM });
		expect(resolved.settings.ca).toEqual([PEM, "inline"]);
	});

	// A typo in the path would otherwise reach the socket as an ordinary
	// certificate rejection — a message about trust that names nothing you could
	// act on. The run continues, because the system store may well be enough.
	it("warns rather than failing when the cafile cannot be read", async () => {
		const resolved = await resolve("cafile=/gone.pem");
		expect(resolved.settings.ca).toEqual([]);
		expect(defined(resolved.warnings[0])).toContain("/gone.pem");
	});

	it("touches no filesystem when nothing is configured", async () => {
		const resolved = await resolve("registry=https://example.com/");
		expect(resolved.settings).toEqual({ rejectUnauthorized: true, ca: [] });
		expect(resolved.warnings).toEqual([]);
	});
});
