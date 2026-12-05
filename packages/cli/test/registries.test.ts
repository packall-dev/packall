import { relative, sep } from "node:path";

import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";

import { Transport } from "@packall/cli-core";
import { parseNpmrc, strictTls, TransportFailureVisibility } from "@packall/npm";
import { Npmrc } from "@packall/npm/command";
import { bundleCommand } from "../src/commands.js";
import { printedBy } from "./printed-by.js";

const RC = "https://rc.example/";
const RC_ACME = "https://rc-acme.example/";
const MIRROR = "https://mirror.example/";
const OTHER = "https://other.example/";

const NPMRC = `registry=${RC}\n@acme:registry=${RC_ACME}`;

const packument = (name: string) =>
	Response.json({
		name,
		"dist-tags": { latest: "1.0.0" },
		versions: {
			"1.0.0": { name, version: "1.0.0", dist: { tarball: `${RC}${name}/-/x-1.0.0.tgz` } },
		},
	});

/**
 * Runs `packall --dry-run` with `argv` against the `.npmrc` above. Every
 * registry holds `lodash` and `@acme/ui`, except the ones in `without`, which
 * hold nothing.
 */
const dryRun = async (argv: ReadonlyArray<string>, without: ReadonlyArray<string> = []) => {
	const requests: Array<string> = [];
	const client = HttpClient.make((request, url) => {
		requests.push(url.href);
		const name = url.pathname.slice(1).replace("%2f", "/");
		const known = !without.includes(`${url.origin}/`);

		return Effect.succeed(
			HttpClientResponse.fromWeb(
				request,
				known ? packument(name) : new Response(null, { status: 404 }),
			),
		);
	});

	const printed = await printedBy(
		bundleCommand,
		[...argv, "--dry-run"],
		Layer.mergeAll(
			Layer.succeed(Npmrc)({
				load: () =>
					Effect.succeed({
						config: parseNpmrc(NPMRC, {}),
						sources: [],
						tls: strictTls,
						warnings: [],
					}),
			}),
			Layer.succeed(Transport)({
				layerFor: () => Layer.succeed(HttpClient.HttpClient)(client),
				canProbeRoot: false,
				readsEveryHeader: true,
				failureVisibility: TransportFailureVisibility.Detailed,
			}),
		),
	);

	return { printed, requests };
};

describe("packall --registry", () => {
	it.each([
		[[], [`${RC}lodash`, `${RC_ACME}@acme%2fui`]],
		[
			["--registry", MIRROR],
			[`${MIRROR}lodash`, `${RC_ACME}@acme%2fui`],
		],
		[
			["--registry", `npm:${MIRROR}`],
			[`${MIRROR}lodash`, `${RC_ACME}@acme%2fui`],
		],
		[
			["--registry", `npm:*=${MIRROR}`],
			[`${MIRROR}lodash`, `${MIRROR}@acme%2fui`],
		],
		[
			["--registry", `all=${MIRROR}`],
			[`${MIRROR}lodash`, `${MIRROR}@acme%2fui`],
		],
		[
			["--registry", `npm:@acme=${MIRROR}`],
			[`${RC}lodash`, `${MIRROR}@acme%2fui`],
		],
		[
			["--registry", `@acme=${MIRROR}`, "--registry", OTHER],
			[`${OTHER}lodash`, `${MIRROR}@acme%2fui`],
		],
	])("with %j, asks %j", async (argv, expected) => {
		const { requests } = await dryRun(["lodash", "@acme/ui", ...argv]);

		expect(requests).toEqual(expected);
	});

	it.each([
		[[], [`${MIRROR}@acme%2fui`], 'Package "@acme/ui" was not found on'],
		[
			["--registry-fallback"],
			[`${MIRROR}@acme%2fui`, `${RC_ACME}@acme%2fui`],
			"resolved 1 package",
		],
	])("with %j after a scope entry, asks %j", async (argv, expected, said) => {
		const { printed, requests } = await dryRun(
			["@acme/ui", "--registry", `@acme=${MIRROR}`, ...argv],
			[MIRROR],
		);

		expect.soft(requests).toEqual(expected);
		expect.soft(printed).toContain(said);
	});

	it.each([
		[[], true],
		[["--registry-fallback"], false],
	])("with %j, warns about an entry behind another: %s", async (argv, warns) => {
		const { printed } = await dryRun([
			"lodash",
			"--registry",
			MIRROR,
			"--registry",
			OTHER,
			...argv,
		]);
		const warning =
			`warning: --registry ${OTHER} is never asked: ${MIRROR} is ahead of it. ` +
			`Pass --registry-fallback to ask it for a package the first does not know.`;

		expect(printed.includes(warning)).toBe(warns);
	});

	it("warns about a bare entry beside a catch-all, fallback or not", async () => {
		const { printed } = await dryRun([
			"lodash",
			"--registry",
			OTHER,
			"--registry",
			`all=${MIRROR}`,
			"--registry-fallback",
		]);

		expect(printed).toContain(
			`warning: --registry ${OTHER} is never asked: *=${MIRROR} replaces the default registry.`,
		);
	});

	it("echoes the registries and the fallback as they were typed", async () => {
		const { printed } = await dryRun([
			"lodash",
			"--registry",
			`npm:*=${MIRROR}`,
			"--registry-fallback",
		]);

		expect(printed).toContain(
			`packall lodash@latest --registry "npm:*=${MIRROR}" --registry-fallback`,
		);
	});

	// `--npmrc` names this file because it has to exist; the stubbed `Npmrc`
	// never reads it.
	it("echoes --npmrc relative to the working directory, and --rewrite-tarball-host", async () => {
		const npmrc = relative(process.cwd(), import.meta.filename)
			.split(sep)
			.join("/");
		const { printed } = await dryRun([
			"lodash",
			"--npmrc",
			import.meta.filename,
			"--rewrite-tarball-host",
		]);

		expect(printed).toContain(
			`packall lodash@latest --npmrc ./${npmrc} --rewrite-tarball-host`,
		);
	});

	it.each([
		["mirror.example", 'mirror.example: "mirror.example" is not an http or https URL'],
		["maven:https://maven.example", "maven:https://maven.example: "],
		["@acme/ui=https://npm.acme.example", '"@acme/ui" is not a scope'],
		[
			"ftp://user:FAKE_TOKEN@mirror.example",
			'ftp://<redacted>@mirror.example: "ftp://<redacted>@mirror.example" is not an http or https URL',
		],
		[
			"ftp://user:FAKE_TOKEN\n@mirror.example/simple/",
			'ftp://<redacted>@mirror.example/simple/: "ftp://<redacted>@mirror.example/simple/" is not an http or https URL',
		],
		[
			"ftp://user:FAKE_TOKEN\t\r@mirror.example/",
			'ftp://<redacted>@mirror.example/: "ftp://<redacted>@mirror.example/" is not an http or https URL',
		],
		[
			"https://user:FAKE_TOKEN\n@mirror.example:bad/",
			'https://<redacted>@mirror.example:bad/: "https://<redacted>@mirror.example:bad/" is not an http or https URL',
		],
		[
			"*=https://user:FAKE_TOKEN\n@mirror.example:bad/",
			'*=https://<redacted>@mirror.example:bad/: "https://<redacted>@mirror.example:bad/" is not an http or https URL',
		],
	])("refuses %s before asking anything", async (value, reason) => {
		const { printed, requests } = await dryRun(["lodash", "--registry", value]);

		expect.soft(printed).toContain("Unrecognised --registry value(s) for npm:");
		expect.soft(printed).toContain(reason);
		expect.soft(printed).not.toContain("FAKE_TOKEN");
		expect.soft(requests).toEqual([]);
	});
});
