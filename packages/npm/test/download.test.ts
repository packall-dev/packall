import { createHash } from "node:crypto";

import { NodeCrypto, NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { ProgressEvent, Registries } from "@packall/core";
import {
	bundle,
	defaultBundleOptions,
	layerCallbackProgress,
	makeEcosystems,
	PackageNotFoundError,
	parseSpec,
	layerRegistries,
	Registry,
} from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { NpmEcosystem } from "../src/ecosystem.js";
import { parsePackument } from "../src/packument.js";
import { defined } from "./defined.js";

const registryUrl = "https://registry.test/";
const content = "hello world";
const bytes = new TextEncoder().encode(content);
const sha1Hex = createHash("sha1").update(bytes).digest("hex");

const npmEcosystem = new NpmEcosystem();
const ecosystems = makeEcosystems(npmEcosystem);

type PublishedDist = { readonly integrity?: string; readonly shasum?: string };

/** A registry serving `demo@1.0.0` with the checksum fields it is given. */
const layerRegistry = (published: PublishedDist): Layer.Layer<Registries> => {
	const packument = defined(
		parsePackument("demo", {
			name: "demo",
			"dist-tags": { latest: "1.0.0" },
			versions: {
				"1.0.0": {
					name: "demo",
					version: "1.0.0",
					dist: { tarball: `${registryUrl}demo/-/demo-1.0.0.tgz`, ...published },
				},
			},
		}),
	);
	const registry = Layer.succeed(Registry)({
		kind: "npm",
		candidates: () => [registryUrl],
		preflight: Effect.void,
		packument: (name) =>
			name === "demo"
				? Effect.succeed(packument)
				: Effect.fail(new PackageNotFoundError(name, registryUrl)),
		metadata: (manifest) => Effect.succeed({ _tag: "Read", edges: manifest.edges }),
		download: () => Effect.succeed(bytes),
	});
	return layerRegistries({ [NpmEcosystem.id]: registry });
};

/** Bundles `demo@1.0.0` into a directory of its own and reads back what the run left. */
const run = (published: PublishedDist, verifyIntegrity: boolean) => {
	const warnings: Array<string> = [];
	const onEvent = (event: ProgressEvent): void => {
		if (event._tag === "Warning") warnings.push(event.message);
	};

	return Effect.runPromise(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const outDir = yield* fs.makeTempDirectoryScoped({ prefix: "packall-test-" });

			const result = yield* bundle([Result.getOrThrow(parseSpec("demo@1.0.0", ecosystems))], {
				...defaultBundleOptions,
				ecosystems,
				layout: "dir",
				outDir,
				force: true,
				verifyIntegrity,
				toolVersion: "test",
			});

			const written = yield* fs.readFileString(
				path.join(outDir, "demo", "-", "demo-1.0.0.tgz"),
			);
			const manifest: unknown = JSON.parse(
				yield* fs.readFileString(path.join(outDir, "bundle-manifest.json")),
			);

			return { warnings, unverified: result.unverified, written, manifest };
		}).pipe(
			Effect.scoped,
			Effect.provide(
				Layer.mergeAll(
					layerRegistry(published),
					layerCallbackProgress(onEvent),
					layerArchiver,
					NodeServices.layer,
					NodeCrypto.layerDigest,
				),
			),
		),
	);
};

const noChecksum = "demo@1.0.0 could not be verified (no checksum supplied for verification)";
const unsupported = 'demo@1.0.0 could not be verified (no supported algorithm in "md5-abc")';

// A nonempty `integrity` that holds nothing the engine can check. One with no
// well-formed token leaves the dist with no hashes, and one with only
// unsupported tokens is quoted as the tokens that parsed.
const unusable: ReadonlyArray<{
	readonly title: string;
	readonly published: PublishedDist;
	readonly warning: string;
	readonly unverified: ReadonlyArray<string>;
}> = [
	{
		title: "a token with no algorithm",
		published: { integrity: "notahash" },
		warning: noChecksum,
		unverified: ["npm:demo@1.0.0"],
	},
	{
		title: "a token with no digest",
		published: { integrity: "sha512-" },
		warning: noChecksum,
		unverified: ["npm:demo@1.0.0"],
	},
	{
		title: "whitespace only",
		published: { integrity: "   " },
		warning: noChecksum,
		unverified: ["npm:demo@1.0.0"],
	},
	{
		title: "a malformed token beside a matching shasum",
		published: { integrity: "notahash", shasum: sha1Hex },
		warning: noChecksum,
		unverified: ["npm:demo@1.0.0"],
	},
	{
		title: "an unsupported token in odd case and spacing",
		published: { integrity: "  MD5-abc  " },
		warning: unsupported,
		unverified: [],
	},
	{
		title: "an unsupported token beside a malformed one",
		published: { integrity: "md5-abc notahash" },
		warning: unsupported,
		unverified: [],
	},
];

describe("downloading a file whose integrity cannot be checked", () => {
	it.each(unusable)("warns and writes the file: $title", async (given) => {
		const result = await run(given.published, true);

		expect.soft(result.warnings).toEqual([given.warning]);
		expect.soft(result.unverified).toEqual(given.unverified);
		expect.soft(result.written).toBe(content);
	});

	it.each(unusable)("says nothing under --no-verify: $title", async (given) => {
		const result = await run(given.published, false);

		expect.soft(result.warnings).toEqual([]);
		expect.soft(result.unverified).toEqual(given.unverified);
		expect.soft(result.written).toBe(content);
	});

	it.each(unusable)("records the fields as published: $title", async (given) => {
		const result = await run(given.published, true);

		expect(result.manifest).toMatchObject({
			packages: [{ name: "demo", files: [given.published] }],
		});
	});
});
