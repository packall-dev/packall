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
 * Resolves against a filesystem that holds exactly the files given. A missing file fails the read.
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
	// `strict-ssl=false` often comes with an internal CA.
	it("turns verification off for strict-ssl=false", () => {
		expect(tlsConfigFor(config("strict-ssl=false")).rejectUnauthorized).toBe(false);
	});

	it("verifies by default", () => {
		expect(tlsConfigFor(config("registry=https://example.com/")).rejectUnauthorized).toBe(true);
	});

	it("verifies for strict-ssl=true", () => {
		expect(tlsConfigFor(config("strict-ssl=true")).rejectUnauthorized).toBe(true);
	});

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

	// An ini file has no multi-line values, and a PEM holding a literal backslash-n is not a
	// certificate.
	it("undoes npm's \\n escaping", () => {
		expect(defined(tlsConfigFor(config(String.raw`ca=a\nb`)).ca[0])).toBe("a\nb");
	});

	// `ca=null` is npm's way of saying "the built-in store only".
	it("ignores ca=null", () => {
		expect(tlsConfigFor(config("ca=null")).ca).toEqual([]);
	});

	it("ignores an empty ca and cafile", () => {
		const tls = tlsConfigFor(config("ca=\ncafile="));
		expect(tls.ca).toEqual([]);
		expect(tls.caFile).toBeUndefined();
	});

	// Losing an intermediate breaks the chain, and the error names a certificate rather than the
	// line.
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

	// Without the warning, a typo in the path would surface as a certificate rejection that names
	// nothing to fix.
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
