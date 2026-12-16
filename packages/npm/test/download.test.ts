import { createHash } from "node:crypto";

import { NodeCrypto, NodeServices } from "@effect/platform-node";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { ProgressEvent, Registries } from "@packall/core";
import {
	bundle,
	bundleResolved,
	defaultBundleOptions,
	IntegrityError,
	layerCallbackProgress,
	layerSilentProgress,
	Layout,
	makeEcosystems,
	PackageNotFoundError,
	parseSpec,
	plan,
	prepareResolved,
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

			return {
				warnings,
				unverified: result.unverified,
				unverifiedFiles: result.unverifiedFiles,
				written,
				manifest,
			};
		}).pipe(
			Effect.scoped,
			Effect.provide(
				Layer.mergeAll(
					layerRegistry(published),
					layerCallbackProgress(onEvent),
					layerArchiver,
					NodeServices.layer,
					// An unexpected digest under --no-verify must fail the test.
					verifyIntegrity ? NodeCrypto.layerDigest : Layer.mock(Digest.Digest, {}),
				),
			),
		),
	);
};

describe.each(["direct", "prepared"])("%s npm manifest", (api) => {
	it.each([true, false])("retains the verified integrity field (enumerable=%s)", (enumerable) => {
		const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
		return Effect.runPromise(
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem;
				const path = yield* Path.Path;
				const outDir = yield* fs.makeTempDirectoryScoped({ prefix: "packall-test-" });
				const options = {
					...defaultBundleOptions,
					ecosystems,
					layout: Layout.Dir,
					outDir,
					toolVersion: "test",
				};
				const spec = Result.getOrThrow(parseSpec("demo@1.0.0", ecosystems));
				const resolution = yield* plan([spec], options);
				const dist = defined(resolution.packages[0]).manifest.dists[0];
				Object.defineProperty(dist, "integrity", { enumerable });
				expect(npmEcosystem.manifestEntry(dist).integrity).toBe(integrity);
				if (api === "direct") yield* bundleResolved(resolution, options);
				else yield* prepareResolved(resolution, options).write;
				const report = yield* fs.readFileString(path.join(outDir, "bundle-manifest.json"));
				expect(JSON.parse(report)).toMatchObject({
					options: { integrityVerified: true },
					packages: [{ files: [{ integrity, path: "demo/-/demo-1.0.0.tgz" }] }],
				});
				expect(
					yield* fs.readFileString(path.join(outDir, "demo", "-", "demo-1.0.0.tgz")),
				).toBe(content);
			}).pipe(
				Effect.scoped,
				Effect.provide(
					Layer.mergeAll(
						layerRegistry({ integrity }),
						layerSilentProgress,
						layerArchiver,
						NodeServices.layer,
						NodeCrypto.layerDigest,
					),
				),
			),
		);
	});
});

const noChecksum = "demo@1.0.0 could not be verified (no checksum supplied for verification)";
const unsupported = 'demo@1.0.0 could not be verified (no supported algorithm in "md5-abc")';

// A nonempty `integrity` that holds nothing the engine can check. One with no
// well-formed token leaves the dist with no hashes, and one with only
// unsupported tokens is quoted as the tokens that parsed.
const unusable: ReadonlyArray<{
	readonly title: string;
	readonly published: PublishedDist;
	readonly warning: string;
}> = [
	{
		title: "a token with no algorithm",
		published: { integrity: "notahash" },
		warning: noChecksum,
	},
	{
		title: "a token with no digest",
		published: { integrity: "sha512-" },
		warning: noChecksum,
	},
	{
		title: "whitespace only",
		published: { integrity: "   " },
		warning: noChecksum,
	},
	{
		title: "a malformed token beside a matching shasum",
		published: { integrity: "notahash", shasum: sha1Hex },
		warning: noChecksum,
	},
	{
		title: "an unsupported token in odd case and spacing",
		published: { integrity: "  MD5-abc  " },
		warning: unsupported,
	},
	{
		title: "an unsupported token beside a malformed one",
		published: { integrity: "md5-abc notahash" },
		warning: unsupported,
	},
];

describe.each([true, false])("downloading with verifyIntegrity=%s", (verifyIntegrity) => {
	it.each(unusable)("reports an unverified file: $title", async (given) => {
		const result = await run(given.published, verifyIntegrity);

		expect.soft(result.warnings).toEqual(verifyIntegrity ? [given.warning] : []);
		expect.soft(result.unverified).toEqual(["npm:demo@1.0.0"]);
		expect.soft([...result.unverifiedFiles]).toEqual([["npm:demo@1.0.0", 1]]);
		expect.soft(result.written).toBe(content);
		expect(result.manifest).toMatchObject({
			packages: [{ name: "demo", files: [given.published] }],
		});
	});

	it("recognizes a supported checksum alongside an unsupported one", async () => {
		const integrity = `md5-abc sha256-${createHash("sha256").update(bytes).digest("base64")}`;
		const result = await run({ integrity }, verifyIntegrity);

		expect.soft(result.warnings).toEqual([]);
		expect.soft(result.unverified).toEqual([]);
		expect.soft(result.unverifiedFiles.size).toBe(0);
		expect(result.manifest).toMatchObject({ packages: [{ files: [{ integrity }] }] });
	});
});

it("fails on a mismatched supported checksum alongside an unsupported one", async () => {
	await expect(run({ integrity: "md5-abc sha256-AAAA" }, true)).rejects.toThrow(IntegrityError);
});
