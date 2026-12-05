import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";

import { Transport } from "@packall/cli-core";
import { TransportFailureVisibility } from "@packall/npm";

const REGISTRY = "https://registry.npmjs.org/";

/**
 * A second registry, which holds one scope and nothing else.
 *
 * It serves that scope's recorded packuments with each file moved to its own
 * origin, as a proxy in front of npmjs does. Any other package asked of it has
 * no fixture, so a run that picks the wrong registry fails.
 */
const SCOPE_REGISTRY = { url: "https://types.registry.test/", scope: "@types/" };

const FIXTURE_DIR = join(import.meta.dirname, "__fixtures__", "registry");

/**
 * The bytes served for a package's one file.
 *
 * Not a real tarball, and nothing in a bundle reads inside one: the engine
 * writes the bytes it downloaded, hard-links them and packs them. Synthetic
 * bytes keep the fixtures small enough to read in a review, and make every
 * recorded size a property of this rule rather than of whatever was published.
 */
const syntheticTarball = (name: string, version: string): Uint8Array =>
	new TextEncoder().encode(`packall conformance fixture\n${name}@${version}\n`);

const sriOf = (bytes: Uint8Array): string =>
	`sha512-${createHash("sha512").update(bytes).digest("base64")}`;

type Packument = {
	readonly name: string;
	readonly versions: Record<string, { readonly dist: { readonly tarball: string } }>;
};

/**
 * The recorded packuments, with each checksum replaced by the one the
 * synthetic bytes actually have.
 *
 * The recorded strings are the real ones npmjs published, which describe the
 * real tarball and not the stand-in, so verification would fail against every
 * fixture. Rewriting here rather than in the recording keeps the fixture files
 * honest about what the registry said.
 */
const load = (): {
	/** By the URL a packument is asked for at, decoded. */
	readonly packuments: Map<string, unknown>;
	readonly tarballs: Map<string, Uint8Array>;
} => {
	const packuments = new Map<string, unknown>();
	const tarballs = new Map<string, Uint8Array>();

	const serve = (raw: Packument, registry: string): void => {
		const versions: Record<string, unknown> = {};

		for (const [version, entry] of Object.entries(raw.versions)) {
			const bytes = syntheticTarball(raw.name, version);
			const tarball = entry.dist.tarball.replace(REGISTRY, registry);
			tarballs.set(tarball, bytes);
			versions[version] = {
				...entry,
				dist: { ...entry.dist, tarball, integrity: sriOf(bytes), shasum: undefined },
			};
		}

		packuments.set(`${registry}${raw.name}`, { ...raw, versions });
	};

	for (const file of readdirSync(FIXTURE_DIR)) {
		const raw: Packument = JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8"));
		serve(raw, REGISTRY);
		if (raw.name.startsWith(SCOPE_REGISTRY.scope)) serve(raw, SCOPE_REGISTRY.url);
	}

	return { packuments, tarballs };
};

/**
 * The registry, replayed, counting what was asked of it.
 *
 * The count is half of what the suite asserts: a memo that stops memoising
 * costs a run one request per edge and changes no output at all, so the
 * request log is the only place that regression is visible.
 *
 * A request the fixtures do not cover is a defect in the case table rather
 * than a condition to report, so it fails the run with the URL that was asked
 * for instead of becoming a 404 the CLI would dutifully explain.
 */
export const layerReplayTransport = (log: Array<string>): Layer.Layer<Transport> =>
	Layer.sync(Transport)(() => {
		const { packuments, tarballs } = load();

		const client = HttpClient.make((request, url) => {
			log.push(url.href);

			const tarball = tarballs.get(url.href);
			if (tarball !== undefined) {
				return Effect.succeed(
					HttpClientResponse.fromWeb(
						request,
						new Response(tarball, {
							headers: { "content-type": "application/octet-stream" },
						}),
					),
				);
			}

			// `@types/react` arrives as `@types%2freact`.
			const packument = packuments.get(decodeURIComponent(url.href));
			if (packument !== undefined) {
				return Effect.succeed(
					HttpClientResponse.fromWeb(
						request,
						new Response(JSON.stringify(packument), {
							headers: { "content-type": "application/json" },
						}),
					),
				);
			}

			return Effect.die(new Error(`conformance: no fixture for ${url.href}`));
		});

		return {
			layerFor: () => Layer.succeed(HttpClient.HttpClient)(client),
			canProbeRoot: false,
			readsEveryHeader: true,
			failureVisibility: TransportFailureVisibility.Detailed,
		};
	});
