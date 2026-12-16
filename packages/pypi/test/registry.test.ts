import { NodeCrypto } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Queue from "effect/Queue";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import type { FileMetadata, PackageManifest } from "@packall/core";
import type { PypiEdgeMetadata } from "../src/metadata/core-metadata.js";
import type { PypiRegistryOptions } from "../src/registry.js";
import { DEFAULT_INDEX, make, SIMPLE_JSON } from "../src/registry.js";
import type { Project } from "./fake-index.js";
import { makeFakeIndex } from "./fake-index.js";
import {
	recorded,
	recordedHtml,
	servable,
	standingIn,
	withoutSidecars,
	withoutSizes,
	withSize,
} from "./fixtures.js";

const INDEX = "https://pypi.test/simple/";
const WHEEL =
	"https://files.pythonhosted.org/packages/f9/9b/335f9764261e915ed497fcdeb11df5dfd6f7bf257d4a6a2a686d80da4d54/requests-2.32.3-py3-none-any.whl";

const WHEEL_NAME = "requests-2.32.3-py3-none-any.whl";
const SDIST_NAME = "requests-2.32.3.tar.gz";

/** The backend `options` configure, with Node's `Digest`. */
const makeBackend = (options: PypiRegistryOptions) =>
	Effect.provide(make(options), NodeCrypto.layerDigest);

/** The `Accept` the Simple API spec's own client sends for a project's page. */
const PAGE_ACCEPT =
	"application/vnd.pypi.simple.v1+json, application/vnd.pypi.simple.v1+html;q=0.2, text/html;q=0.01";

/**
 * Whether the Fetch standard lets a page send `value` as `Accept` without a
 * preflight: at most 128 bytes, none a control byte but tab, nor one of
 * `"():<>?@[\]{}` or DEL.
 */
const isCorsSafelistedAccept = (value: string): boolean =>
	value.length <= 128 &&
	[...value].every((char) => {
		const code = char.charCodeAt(0);
		return (code >= 0x20 || code === 0x09) && code !== 0x7f && !'"():<>?@[\\]{}'.includes(char);
	});

const MOVED = "https://cdn.test/simple/demo/";
const MOVED_FILE = "https://cdn.test/files/demo-1.0.tar.gz";

/** The page of `demo` in `format`, listing its one file by a URL relative to the page. */
const movedPage = (format: "JSON" | "HTML") => () =>
	format === "JSON"
		? new Response(
				JSON.stringify({
					meta: { "api-version": "1.1" },
					name: "demo",
					files: [{ filename: "demo-1.0.tar.gz", url: "../../files/demo-1.0.tar.gz" }],
				}),
				{ headers: { "content-type": SIMPLE_JSON } },
			)
		: new Response(
				'<!DOCTYPE html><html><body><a href="../../files/demo-1.0.tar.gz">demo-1.0.tar.gz</a></body></html>',
				{ headers: { "content-type": "application/vnd.pypi.simple.v1+html" } },
			);

/** `project`'s HTML page without the sidecars it reports. */
const htmlWithoutSidecars = (project: Project): Project => ({
	...project,
	page: project.page.replaceAll(/ data-(?:core|dist-info)-metadata="[^"]*"/g, ""),
});

/** An HTML page served as `text/html`, with `meta` in its head. */
const htmlPage = (body: string, meta = "") =>
	new Response(`<!DOCTYPE html><html><head>${meta}</head><body>${body}</body></html>`, {
		headers: { "content-type": "text/html; charset=utf-8" },
	});

/** A backend asking the fake index, with no retries, and the log of what it fetched. */
const backend = (
	options: PypiRegistryOptions = {},
	projects: ReadonlyArray<Project> = [recorded("requests")],
) => {
	const index = makeFakeIndex(projects);
	return Effect.map(
		makeBackend({ indexes: [INDEX], retries: 0, ...options }).pipe(
			Effect.provideService(HttpClient.HttpClient, index.client),
		),
		(service) => ({ service, log: index.log }),
	);
};

/** What `project`'s backend reads about the dependencies of one of its files, and what it fetched. */
const metadataOf = (project: Project, name: string, version: string, filename: string) =>
	Effect.gen(function* () {
		const { service, log } = yield* backend({}, [project]);
		const manifest = (yield* service.packument(name, INDEX)).versions[version];
		const dist = manifest?.dists.find((file) => file.filename === filename);
		if (manifest === undefined || dist === undefined)
			throw new Error(`${filename} is not on the page`);
		const metadata = yield* service.metadata(manifest, dist, INDEX);
		return { metadata, log: log.slice(1), url: dist.tarball };
	});

/** requests' `Requires-Dist`, as edges carry them. */
const REQUESTS_EDGES = [
	["charset-normalizer", "<4,>=2", undefined],
	["idna", "<4,>=2.5", undefined],
	["urllib3", "<3,>=1.21.1", undefined],
	["certifi", ">=2017.4.17", undefined],
	["pysocks", "!=1.5.7,>=1.5.6", "extra == 'socks'"],
	["chardet", "<6,>=3.0.2", "extra == 'use_chardet_on_py3'"],
];

const edgesOf = (metadata: FileMetadata<PypiEdgeMetadata>) =>
	metadata._tag === "Read"
		? metadata.edges.map((edge) => [edge.name, edge.requirement, edge.metadata.marker])
		: metadata;

/** A backend whose every request is answered with `response`. */
const answering = (response: () => Response) =>
	makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
		Effect.provideService(
			HttpClient.HttpClient,
			HttpClient.make((request) =>
				Effect.succeed(HttpClientResponse.fromWeb(request, response())),
			),
		),
	);

/** A backend asking the fake index for `project`, except where `answer` gives a response for a URL. */
const serving = (project: Project, answer: (url: string) => Response | undefined) => {
	const index = makeFakeIndex([project]);
	return makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
		Effect.provideService(
			HttpClient.HttpClient,
			HttpClient.make((request, url) => {
				const response = answer(url.href);
				return response === undefined
					? index.client.execute(request)
					: Effect.succeed(HttpClientResponse.fromWeb(request, response));
			}),
		),
	);
};

describe("the PyPI backend", () => {
	it.effect("reads a project's page once, at its normalized name", () =>
		Effect.gen(function* () {
			const { service, log } = yield* backend();
			const first = yield* service.packument("Requests", INDEX);
			yield* service.packument("requests", INDEX);

			expect.soft(Object.keys(first.versions)).toEqual(["2.32.3"]);
			expect.soft(log).toEqual([`${INDEX}requests/`]);
		}),
	);

	it.effect.each([
		["JSON", recorded],
		["HTML", recordedHtml],
	] as const)(
		"fails with PackageNotFoundError for a project an index serving %s does not have",
		([, project]) =>
			Effect.gen(function* () {
				const { service } = yield* backend({}, [project("requests")]);
				const error = yield* Effect.flip(service.packument("nothing-here", INDEX));

				expect(error).toMatchObject({ _tag: "PackageNotFoundError", registry: INDEX });
			}),
	);

	it.effect.each([
		["names no user-agent of its own", undefined, undefined],
		["sends the headers it is given", { "user-agent": "a-tool/1.0" }, "a-tool/1.0"],
	] as const)("%s, on the preflight, a page and a range", ([, headers, expected]) =>
		Effect.gen(function* () {
			const index = makeFakeIndex([withoutSidecars(recorded("requests"))]);
			const seen: Array<string | undefined> = [];
			const service = yield* makeBackend({ indexes: [INDEX], retries: 0, headers }).pipe(
				Effect.provideService(
					HttpClient.HttpClient,
					HttpClient.make((request) => {
						seen.push(request.headers["user-agent"]);
						return request.method === "HEAD"
							? Effect.succeed(
									HttpClientResponse.fromWeb(request, new Response(null)),
								)
							: index.client.execute(request);
					}),
				),
			);
			yield* service.preflight;
			const manifest = (yield* service.packument("requests", INDEX)).versions["2.32.3"];
			if (manifest === undefined) throw new Error("2.32.3 is not on the page");
			yield* service.metadata(manifest, manifest.dists[0], INDEX);

			expect(seen).toEqual([expected, expected, expected]);
		}),
	);

	describe.each([
		["lower case", { accept: "text/plain", range: "bytes=0-0" }],
		["another case", { Accept: "text/plain", Range: "bytes=0-0" }],
	])("given accept and range in %s", (_, headers) => {
		/** A backend given `headers`, asking the fake index for `project`, and what each request carried. */
		const recording = (project: Project) =>
			Effect.gen(function* () {
				const index = makeFakeIndex([project]);
				const seen: Array<readonly [string | undefined, string | undefined]> = [];
				const service = yield* makeBackend({ indexes: [INDEX], retries: 0, headers }).pipe(
					Effect.provideService(
						HttpClient.HttpClient,
						HttpClient.make((request) => {
							seen.push([request.headers["accept"], request.headers["range"]]);
							return index.client.execute(request);
						}),
					),
				);
				const manifest = (yield* service.packument("requests", INDEX)).versions["2.32.3"];
				if (manifest === undefined) throw new Error("2.32.3 is not on the page");
				return { service, manifest, seen };
			});

		it.effect("keeps its own, and asks for a wheel's end", () =>
			Effect.gen(function* () {
				const { service, manifest, seen } = yield* recording(
					withoutSidecars(recorded("requests")),
				);
				const metadata = yield* service.metadata(manifest, manifest.dists[0], INDEX);

				expect.soft(edgesOf(metadata)).toEqual(REQUESTS_EDGES);
				expect.soft(seen[0]?.[0]).toBe(PAGE_ACCEPT);
				expect.soft(seen.map(([, range]) => range)).toEqual([undefined, "bytes=-64928"]);
			}),
		);

		it.effect("reads a whole sidecar and a whole download, asking for no range", () =>
			Effect.gen(function* () {
				const project = recorded("requests");
				const { service, manifest, seen } = yield* recording(project);
				const metadata = yield* service.metadata(manifest, manifest.dists[0], INDEX);
				const bytes = yield* service.download(manifest, manifest.dists[0], INDEX);

				expect.soft(edgesOf(metadata)).toEqual(REQUESTS_EDGES);
				expect.soft(bytes).toEqual(project.files.get(WHEEL_NAME));
				expect
					.soft(seen.map(([, range]) => range))
					.toEqual([undefined, undefined, undefined]);
			}),
		);
	});

	it.effect("downloads a file from the URL the page lists", () =>
		Effect.gen(function* () {
			const { service, log } = yield* backend();
			const packument = yield* service.packument("requests", INDEX);
			const manifest = packument.versions["2.32.3"];
			if (manifest === undefined) throw new Error("2.32.3 is not on the page");
			const bytes = yield* service.download(manifest, manifest.dists[0], INDEX);

			expect.soft(bytes).toEqual(recorded("requests").files.get(manifest.dists[0].filename));
			expect.soft(log).toEqual([`${INDEX}requests/`, WHEEL]);
		}),
	);

	describe("the dependencies of a file", () => {
		it.effect("are read from the wheel's PEP 658 sidecar", () =>
			Effect.gen(function* () {
				const { metadata, log } = yield* metadataOf(
					recorded("requests"),
					"requests",
					"2.32.3",
					WHEEL_NAME,
				);

				expect.soft(edgesOf(metadata)).toEqual(REQUESTS_EDGES);
				expect.soft(log).toEqual([`${WHEEL}.metadata`]);
			}),
		);

		it.effect("appends .metadata to the wheel URL path before any query string", () =>
			Effect.gen(function* () {
				const sidecarBytes = recorded("requests").files.get(`${WHEEL_NAME}.metadata`);
				if (sidecarBytes === undefined) throw new Error("missing recorded sidecar");
				const asked: Array<string> = [];
				const wheelUrl = `https://mirror.test/files/${WHEEL_NAME}?cache=1`;
				const expectedSidecarUrl = `https://mirror.test/files/${WHEEL_NAME}.metadata?cache=1`;
				const service = yield* makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
					Effect.provideService(
						HttpClient.HttpClient,
						HttpClient.make((request, url) => {
							asked.push(url.href);
							if (url.href === `${INDEX}requests/`) {
								return Effect.succeed(
									HttpClientResponse.fromWeb(
										request,
										new Response(
											JSON.stringify({
												meta: { "api-version": "1.1" },
												name: "requests",
												files: [
													{
														filename: WHEEL_NAME,
														url: wheelUrl,
														"core-metadata": true,
													},
												],
											}),
											{ headers: { "content-type": SIMPLE_JSON } },
										),
									),
								);
							}
							if (url.href === expectedSidecarUrl) {
								return Effect.succeed(
									HttpClientResponse.fromWeb(request, new Response(sidecarBytes)),
								);
							}
							return Effect.succeed(
								HttpClientResponse.fromWeb(
									request,
									new Response(null, { status: 404 }),
								),
							);
						}),
					),
				);
				const manifest = (yield* service.packument("requests", INDEX)).versions["2.32.3"];
				if (manifest === undefined) throw new Error("2.32.3 is not on the page");
				const metadata = yield* service.metadata(manifest, manifest.dists[0], INDEX);

				expect.soft(edgesOf(metadata)).toEqual(REQUESTS_EDGES);
				expect.soft(asked).toEqual([`${INDEX}requests/`, expectedSidecarUrl]);
			}),
		);

		it.effect("are read from the wheel's ZIP directory by byte range, without a sidecar", () =>
			Effect.gen(function* () {
				const { metadata, log } = yield* metadataOf(
					withoutSidecars(recorded("requests")),
					"requests",
					"2.32.3",
					WHEEL_NAME,
				);

				expect.soft(edgesOf(metadata)).toEqual(REQUESTS_EDGES);
				// No more than the 64,928 bytes the page gives, which the end record's
				// longest comment would ask past.
				expect.soft(log).toEqual([`${WHEEL} bytes=-64928`]);
			}),
		);

		it.effect.each([
			["a JSON page", withoutSizes(withoutSidecars(recorded("requests")))],
			["an HTML page", htmlWithoutSidecars(recordedHtml("requests"))],
		] as const)(
			"ask the host for a wheel's size where %s gives none, then for no more of its end than it holds",
			([, project]) =>
				Effect.gen(function* () {
					const { metadata, log } = yield* metadataOf(
						project,
						"requests",
						"2.32.3",
						WHEEL_NAME,
					);

					expect.soft(edgesOf(metadata)).toEqual(REQUESTS_EDGES);
					expect.soft(log).toEqual([`${WHEEL} bytes=0-0`, `${WHEEL} bytes=-64928`]);
				}),
		);

		it.effect("read a wheel's end when its host refuses the size probe", () =>
			Effect.gen(function* () {
				const filename = "urllib3-2.8.0-py3-none-any.whl";
				const index = makeFakeIndex([withoutSizes(withoutSidecars(servable("urllib3")))]);
				const asked: Array<string> = [];
				const service = yield* makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
					Effect.provideService(
						HttpClient.HttpClient,
						HttpClient.make((request) => {
							const range = request.headers["range"];
							if (range !== undefined) asked.push(range);
							return range === "bytes=0-0"
								? Effect.succeed(
										HttpClientResponse.fromWeb(
											request,
											new Response(null, { status: 416 }),
										),
									)
								: index.client.execute(request);
						}),
					),
				);
				const manifest = (yield* service.packument("urllib3", INDEX)).versions["2.8.0"];
				const dist = manifest?.dists.find((file) => file.filename === filename);
				if (manifest === undefined || dist === undefined)
					throw new Error(`${filename} is not on the page`);
				const metadata = yield* service.metadata(manifest, dist, INDEX);

				expect.soft(edgesOf(metadata)).toContainEqual(["h2", "<5,>=4", "extra == 'h2'"]);
				expect.soft(asked).toEqual(["bytes=0-0", "bytes=-65557"]);
			}),
		);

		// A browser reads a 206 this way from a host that does not expose
		// `Content-Range`, so the size probe gets nothing.
		it.effect(
			"cannot say from a wheel shorter than its end's longest comment when the host gives no size",
			() =>
				Effect.gen(function* () {
					const index = makeFakeIndex([htmlWithoutSidecars(recordedHtml("requests"))]);
					const service = yield* makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
						Effect.provideService(
							HttpClient.HttpClient,
							HttpClient.make((request) =>
								request.headers["range"] === "bytes=0-0"
									? Effect.succeed(
											HttpClientResponse.fromWeb(
												request,
												new Response("x", { status: 206 }),
											),
										)
									: index.client.execute(request),
							),
						),
					);
					const manifest = (yield* service.packument("requests", INDEX)).versions[
						"2.32.3"
					];
					if (manifest === undefined) throw new Error("2.32.3 is not on the page");
					const metadata = yield* service.metadata(manifest, manifest.dists[0], INDEX);

					expect.soft(metadata).toEqual({
						_tag: "Unknown",
						reason: `Unexpected response from ${WHEEL}: HTTP 416`,
					});
					expect.soft(index.log.slice(1)).toEqual([`${WHEEL} bytes=-65557`]);
				}),
		);

		it.effect(
			"place the end of a wheel longer than the range asked for by its Content-Range",
			() =>
				Effect.gen(function* () {
					const { metadata, log, url } = yield* metadataOf(
						withoutSidecars(servable("urllib3")),
						"urllib3",
						"2.8.0",
						"urllib3-2.8.0-py3-none-any.whl",
					);

					expect
						.soft(edgesOf(metadata))
						.toContainEqual(["h2", "<5,>=4", "extra == 'h2'"]);
					expect.soft(log).toEqual([`${url} bytes=-65557`]);
				}),
		);

		it.effect.each([0, 21, 999_999])(
			"ask for the end record's longest reach when the page gives a large wheel's size as %d",
			(size) =>
				Effect.gen(function* () {
					const filename = "urllib3-2.8.0-py3-none-any.whl";
					const { metadata, log, url } = yield* metadataOf(
						withSize(withoutSidecars(servable("urllib3")), filename, size),
						"urllib3",
						"2.8.0",
						filename,
					);

					expect.soft(metadata._tag).toBe("Read");
					expect.soft(log).toEqual([`${url} bytes=-65557`]);
				}),
		);

		it.effect("cannot say from a wheel whose page gives a size past its end", () =>
			Effect.gen(function* () {
				const { metadata, log } = yield* metadataOf(
					withSize(withoutSidecars(recorded("requests")), WHEEL_NAME, 64_929),
					"requests",
					"2.32.3",
					WHEEL_NAME,
				);

				expect.soft(metadata).toEqual({
					_tag: "Unknown",
					reason: `Unexpected response from ${WHEEL}: HTTP 416`,
				});
				expect.soft(log).toEqual([`${WHEEL} bytes=-64929`]);
			}),
		);

		// A browser gets this from a 416 sent with no CORS headers. Read as an
		// unanswered file, it would let the run finish with an incomplete closure.
		it.effect("fail when a range gets no answer at all", () =>
			Effect.gen(function* () {
				const index = makeFakeIndex([withoutSidecars(recorded("requests"))]);
				const service = yield* makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
					Effect.provideService(
						HttpClient.HttpClient,
						HttpClient.make((request, url) =>
							url.href === WHEEL
								? Effect.fail(
										new HttpClientError.HttpClientError({
											reason: new HttpClientError.TransportError({ request }),
										}),
									)
								: index.client.execute(request),
						),
					),
				);
				const manifest = (yield* service.packument("requests", INDEX)).versions["2.32.3"];
				if (manifest === undefined) throw new Error("2.32.3 is not on the page");
				const error = yield* Effect.flip(
					service.metadata(manifest, manifest.dists[0], INDEX),
				);

				expect(error).toMatchObject({ _tag: "RegistryUnreachableError" });
			}),
		);

		it.effect.each([
			["reads a whole file sent for a range", 200, true, REQUESTS_EDGES],
			[
				"cannot say from a partial answer that names no range",
				206,
				false,
				{
					_tag: "Unknown",
					reason: `Unexpected response from ${WHEEL}: a partial answer named no byte range`,
				},
			],
		] as const)("%s", ([, status, whole, expected]) =>
			Effect.gen(function* () {
				const wheel = recorded("requests").files.get(WHEEL_NAME) ?? new Uint8Array();
				const service = yield* serving(withoutSidecars(recorded("requests")), (url) =>
					url === WHEEL
						? new Response(whole ? wheel : wheel.slice(-100), { status })
						: undefined,
				);
				const manifest = (yield* service.packument("requests", INDEX)).versions["2.32.3"];
				if (manifest === undefined) throw new Error("2.32.3 is not on the page");

				expect(
					edgesOf(yield* service.metadata(manifest, manifest.dists[0], INDEX)),
				).toEqual(expected);
			}),
		);

		it.effect("fail when the server answers a range with an error worth retrying", () =>
			Effect.gen(function* () {
				const service = yield* serving(withoutSidecars(recorded("requests")), (url) =>
					url === WHEEL ? new Response(null, { status: 503 }) : undefined,
				);
				const manifest = (yield* service.packument("requests", INDEX)).versions["2.32.3"];
				if (manifest === undefined) throw new Error("2.32.3 is not on the page");
				const error = yield* Effect.flip(
					service.metadata(manifest, manifest.dists[0], INDEX),
				);

				expect(error).toMatchObject({ _tag: "RegistryResponseError", status: 503 });
			}),
		);

		it.effect("fall back to the wheel when the sidecar the page reports is not served", () =>
			Effect.gen(function* () {
				const service = yield* serving(recorded("requests"), (url) =>
					url.endsWith(".metadata") ? new Response(null, { status: 404 }) : undefined,
				);
				const manifest = (yield* service.packument("requests", INDEX)).versions["2.32.3"];
				if (manifest === undefined) throw new Error("2.32.3 is not on the page");

				expect(
					edgesOf(yield* service.metadata(manifest, manifest.dists[0], INDEX)),
				).toEqual(REQUESTS_EDGES);
			}),
		);

		it.effect.each([
			["a sidecar", "requests", "2.32.3", WHEEL_NAME, `${WHEEL_NAME}.metadata`],
			["an sdist", "cryptography", "45.0.7", "cryptography-45.0.7.tar.gz", undefined],
		] as const)(
			"fail when %s does not match the page's digest",
			([, name, version, filename, read]) =>
				Effect.gen(function* () {
					const served = read ?? filename;
					const service = yield* serving(recorded(name), (url) =>
						url.endsWith(`/${served}`)
							? new Response(
									`Metadata-Version: 2.4\nName: ${name}\nRequires-Dist: other==9.0\n`,
								)
							: undefined,
					);
					const manifest = (yield* service.packument(name, INDEX)).versions[version];
					const dist = manifest?.dists.find((file) => file.filename === filename);
					if (manifest === undefined || dist === undefined)
						throw new Error(`${filename} is not on the page`);
					const error = yield* Effect.flip(service.metadata(manifest, dist, INDEX));

					expect(error).toMatchObject({ _tag: "IntegrityError", filename: served });
				}),
		);

		it.effect("are read from an sdist's PKG-INFO when PEP 643 makes it static", () =>
			Effect.gen(function* () {
				const inflate = vi.spyOn(globalThis, "DecompressionStream");
				yield* Effect.addFinalizer(() => Effect.sync(() => inflate.mockRestore()));
				const { metadata, log, url } = yield* metadataOf(
					recorded("cryptography"),
					"cryptography",
					"45.0.7",
					"cryptography-45.0.7.tar.gz",
				);

				expect.soft(inflate).toHaveBeenCalledExactlyOnceWith("gzip");
				expect.soft(metadata._tag === "Read" && metadata.edges.length).toBe(23);
				expect
					.soft(edgesOf(metadata))
					.toContainEqual(["cffi", ">=1.14", "platform_python_implementation != 'PyPy'"]);
				expect.soft(log).toEqual([url]);
			}),
		);

		it.effect("are unknown for an sdist whose PKG-INFO a build may change", () =>
			Effect.gen(function* () {
				const { metadata } = yield* metadataOf(
					recorded("requests"),
					"requests",
					"2.32.3",
					SDIST_NAME,
				);

				expect(metadata).toEqual({
					_tag: "Unknown",
					reason: "its PKG-INFO is Metadata-Version 2.1, whose dependencies a build may change",
				});
			}),
		);
	});

	describe("what building an sdist needs", () => {
		const CRYPTOGRAPHY_SDIST = "cryptography-45.0.7.tar.gz";

		/** What `project`'s backend reads of what building one of its files needs, after its metadata where `first` asks. */
		const buildOf = (project: Project, name: string, filename: string, first = false) =>
			Effect.gen(function* () {
				const { service, log } = yield* backend({}, [project]);
				const manifest = Object.values((yield* service.packument(name, INDEX)).versions)[0];
				const dist = manifest?.dists.find((file) => file.filename === filename);
				if (manifest === undefined || dist === undefined)
					throw new Error(`${filename} is not on the page`);
				if (first) yield* service.metadata(manifest, dist, INDEX);
				const requirements = yield* service.buildRequirements(manifest, dist, INDEX);
				return { requirements, log: log.slice(1), url: dist.tarball };
			});

		it.effect("is its pyproject.toml's [build-system].requires, as written", () =>
			Effect.gen(function* () {
				const { requirements, log, url } = yield* buildOf(
					recorded("cryptography"),
					"cryptography",
					CRYPTOGRAPHY_SDIST,
				);

				expect.soft(requirements).toEqual({
					_tag: "Read",
					requirements: [
						"maturin>=1.8.6,<2",
						"cffi>=1.14; platform_python_implementation != 'PyPy'",
						"setuptools!=74.0.0,!=74.1.0,!=74.1.1,!=74.1.2",
					],
				});
				expect.soft(log).toEqual([url]);
			}),
		);

		it.effect("is read from the download its metadata took, without another", () =>
			Effect.gen(function* () {
				const { requirements, log, url } = yield* buildOf(
					recorded("cryptography"),
					"cryptography",
					CRYPTOGRAPHY_SDIST,
					true,
				);

				expect.soft(requirements._tag).toBe("Read");
				expect.soft(log).toEqual([url]);
			}),
		);

		it.effect("is what pip builds with where a pyproject.toml has no [build-system]", () =>
			Effect.gen(function* () {
				const { requirements } = yield* buildOf(
					recorded("requests"),
					"requests",
					SDIST_NAME,
				);

				expect(requirements).toEqual({
					_tag: "Read",
					requirements: ["setuptools>=40.8.0"],
				});
			}),
		);

		it.effect("is unknown, saying why, for an sdist that is not a readable archive", () =>
			Effect.gen(function* () {
				const { requirements } = yield* buildOf(
					standingIn(recorded("cryptography"), [CRYPTOGRAPHY_SDIST]),
					"cryptography",
					CRYPTOGRAPHY_SDIST,
				);

				expect(requirements).toEqual({
					_tag: "Unknown",
					reason: "its pyproject.toml could not be read: it is not a readable .tar.gz",
				});
			}),
		);

		it.effect("fails for an sdist that does not match its page's sha256", () =>
			Effect.gen(function* () {
				const project = recorded("cryptography");
				const tampered: Project = {
					...project,
					files: new Map([[CRYPTOGRAPHY_SDIST, new TextEncoder().encode("tampered")]]),
				};
				const error = yield* Effect.flip(
					buildOf(tampered, "cryptography", CRYPTOGRAPHY_SDIST),
				);

				expect(error).toMatchObject({
					_tag: "IntegrityError",
					filename: CRYPTOGRAPHY_SDIST,
				});
			}),
		);
	});

	it.effect("asks the indexes it is given, in order, and pypi.org without any", () =>
		Effect.gen(function* () {
			const given = yield* backend({ indexes: [INDEX, "https://mirror.test/simple"] });
			const none = yield* backend({ indexes: undefined });

			expect
				.soft(given.service.candidates("requests"))
				.toEqual([INDEX, "https://mirror.test/simple/"]);
			expect.soft(none.service.candidates("requests")).toEqual([DEFAULT_INDEX]);
		}),
	);

	it.effect("checks the first index with HEAD, and takes any answer below 500", () =>
		Effect.gen(function* () {
			const { service, log } = yield* backend();
			yield* service.preflight;

			expect(log).toEqual([INDEX]);
		}),
	);

	it.effect.each([
		[
			"a media type it does not read",
			() =>
				new Response("requests-2.32.3.tar.gz", {
					headers: { "content-type": "text/plain" },
				}),
			"the index answered with text/plain, and only PEP 691 JSON and PEP 503 HTML are read",
		],
		[
			"an HTML page of a newer repository version",
			() => htmlPage("", '<meta name="pypi:repository-version" content="2.0">'),
			"the page is Simple API 2.0, and only 1.x is read",
		],
		[
			"an HTML body that holds no element",
			() => new Response("Not Found", { headers: { "content-type": "text/html" } }),
			"response is not a PEP 503 project page",
		],
		[
			"a newer API version",
			() =>
				new Response(
					JSON.stringify({ meta: { "api-version": "2.0" }, name: "x", files: [] }),
					{
						headers: { "content-type": "application/vnd.pypi.simple.v1+json" },
					},
				),
			"the page is Simple API 2.0, and only 1.x is read",
		],
		["a 401", () => new Response(null, { status: 401 }), "rejected the request with HTTP 401"],
	] as const)("refuses %s", ([, response, said]) =>
		Effect.gen(function* () {
			const service = yield* answering(response);
			const error = yield* Effect.flip(service.packument("requests", INDEX));

			expect(error.message).toContain(said);
		}),
	);
	it.effect(
		"asks an index that answers with a media type it does not read once, retries or not",
		() =>
			Effect.gen(function* () {
				const asked: Array<string> = [];
				const service = yield* makeBackend({ indexes: [INDEX], retries: 3 }).pipe(
					Effect.provideService(
						HttpClient.HttpClient,
						HttpClient.make((request, url) => {
							asked.push(url.href);
							return Effect.succeed(
								HttpClientResponse.fromWeb(
									request,
									new Response("<html></html>", {
										headers: { "content-type": "text/plain" },
									}),
								),
							);
						}),
					),
				);
				yield* Effect.flip(service.packument("requests", INDEX));

				expect(asked).toEqual([`${INDEX}requests/`]);
			}),
	);

	it.effect("retries a 503 after 400 ms and then 800 ms, and reads the page it gets", () =>
		Effect.gen(function* () {
			const index = makeFakeIndex([recorded("requests")]);
			const asked = yield* Queue.unbounded<void>();
			let requests = 0;
			const service = yield* makeBackend({ indexes: [INDEX], retries: 2 }).pipe(
				Effect.provideService(
					HttpClient.HttpClient,
					HttpClient.make((request) => {
						requests += 1;
						return Queue.offer(asked, undefined).pipe(
							Effect.andThen(
								requests <= 2
									? Effect.succeed(
											HttpClientResponse.fromWeb(
												request,
												new Response(null, { status: 503 }),
											),
										)
									: index.client.execute(request),
							),
						);
					}),
				),
			);
			const fiber = yield* service.packument("requests", INDEX).pipe(Effect.forkChild);

			for (const delayMs of [400, 800]) {
				yield* Queue.take(asked);
				yield* TestClock.adjust(delayMs - 1);
				expect(yield* Queue.size(asked)).toBe(0);
				yield* TestClock.adjust(1);
			}
			yield* Queue.take(asked);

			expect(Object.keys((yield* Fiber.join(fiber)).versions)).toContain("2.32.3");
			expect(requests).toBe(3);
		}),
	);

	it.effect("gives up on an index that never answers once the request timeout passes", () =>
		Effect.gen(function* () {
			const asked = yield* Deferred.make<void>();
			const service = yield* makeBackend({
				indexes: [INDEX],
				retries: 0,
				requestTimeoutMs: 5_000,
			}).pipe(
				Effect.provideService(
					HttpClient.HttpClient,
					HttpClient.make(() =>
						Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never)),
					),
				),
			);
			const fiber = yield* service
				.packument("requests", INDEX)
				.pipe(Effect.flip, Effect.forkChild);

			yield* Deferred.await(asked);
			yield* TestClock.adjust(4_999);
			expect(fiber.pollUnsafe()).toBeUndefined();
			yield* TestClock.adjust(1);

			const error = yield* Fiber.join(fiber);
			expect(error).toMatchObject({
				_tag: "RegistryUnreachableError",
				timeoutMs: 5_000,
			});
			expect(error.message).toContain("whether the registry requires a proxy");
			expect(error.message).not.toContain(".npmrc");
		}),
	);

	it.effect.each(
		(["JSON", "HTML"] as const).flatMap((format) => [
			// Effect follows the redirect, and the moved page is asked for itself.
			[
				`a ${format} page`,
				"Effect",
				(): Record<string, () => Response> => ({
					[`${INDEX}demo/`]: () =>
						new Response(null, { status: 301, headers: { location: MOVED } }),
					[MOVED]: movedPage(format),
				}),
				[`${INDEX}demo/`, MOVED, MOVED_FILE],
			] as const,
			// `fetch` follows it, and answers the first request with the moved page.
			[
				`a ${format} page`,
				"fetch",
				(): Record<string, () => Response> => ({
					[`${INDEX}demo/`]: () => {
						const response = movedPage(format)();
						Object.defineProperty(response, "url", { value: MOVED });
						return response;
					},
				}),
				[`${INDEX}demo/`, MOVED_FILE],
			] as const,
		]),
	)(
		"reads a relative file URL in %s against the page a redirect moved to, when %s follows it",
		([, , pages, expected]) =>
			Effect.gen(function* () {
				const bytes = new TextEncoder().encode("an sdist");
				const routes: Record<string, () => Response> = {
					...pages(),
					[MOVED_FILE]: () => new Response(bytes),
				};
				const asked: Array<string> = [];
				const service = yield* makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
					Effect.provideService(
						HttpClient.HttpClient,
						HttpClient.make((request, url) => {
							asked.push(url.href);
							const route = routes[url.href];
							return Effect.succeed(
								HttpClientResponse.fromWeb(
									request,
									route === undefined
										? new Response(null, { status: 404 })
										: route(),
								),
							);
						}),
					),
				);
				const manifest = (yield* service.packument("demo", INDEX)).versions["1.0"];
				if (manifest === undefined) throw new Error("1.0 is not on the page");
				const downloaded = yield* service.download(manifest, manifest.dists[0], INDEX);

				expect.soft(asked).toEqual(expected);
				expect.soft(downloaded).toEqual(bytes);
			}),
	);
});

describe("an index that serves HTML", () => {
	it.effect(
		"reads a project from an index that serves only HTML, and a wheel's dependencies from the sidecar it reports",
		() =>
			Effect.gen(function* () {
				const { service, log } = yield* backend({}, [recordedHtml("requests")]);
				const manifest = (yield* service.packument("Requests", INDEX)).versions["2.32.3"];
				if (manifest === undefined) throw new Error("2.32.3 is not on the page");
				const metadata = yield* service.metadata(manifest, manifest.dists[0], INDEX);

				expect
					.soft(manifest.dists.map((dist) => [dist.filename, dist.tarball, dist.size]))
					.toEqual([
						[WHEEL_NAME, WHEEL, undefined],
						[
							SDIST_NAME,
							expect.stringMatching(/\/requests-2\.32\.3\.tar\.gz$/),
							undefined,
						],
					]);
				expect.soft(edgesOf(metadata)).toEqual(REQUESTS_EDGES);
				expect.soft(log).toEqual([`${INDEX}requests/`, `${WHEEL}.metadata`]);
			}),
	);

	it.effect("reads an HTML page served as text/html, whatever its parameters", () =>
		Effect.gen(function* () {
			const service = yield* answering(() =>
				htmlPage(
					'<a href="https://files.test/demo-1.0.tar.gz#sha256=ab12" data-requires-python="&gt;=3.9">demo-1.0.tar.gz</a>',
				),
			);
			const manifest = (yield* service.packument("demo", INDEX)).versions["1.0"];

			expect.soft(manifest?.dists).toEqual([
				{
					tarball: "https://files.test/demo-1.0.tar.gz",
					filename: "demo-1.0.tar.gz",
					hashes: [{ algorithm: "sha256", digest: "ab12", encoding: "hex" }],
				},
			]);
			expect.soft(manifest?.metadata.requiresPython).toEqual({
				"https://files.test/demo-1.0.tar.gz": ">=3.9",
			});
		}),
	);

	it.effect.each([
		["JSON", recorded],
		["HTML", recordedHtml],
	] as const)(
		"asks an index serving %s for a page with the spec's Accept, which a browser sends without a preflight",
		([, project]) =>
			Effect.gen(function* () {
				const index = makeFakeIndex([project("requests")]);
				const accepts: Array<string | undefined> = [];
				const service = yield* makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
					Effect.provideService(
						HttpClient.HttpClient,
						HttpClient.make((request) => {
							accepts.push(request.headers["accept"]);
							return index.client.execute(request);
						}),
					),
				);
				const { versions } = yield* service.packument("requests", INDEX);
				const [accept = ""] = accepts;

				expect.soft(Object.keys(versions)).toEqual(["2.32.3"]);
				expect.soft(accept).toBe(PAGE_ACCEPT);
				expect.soft(isCorsSafelistedAccept(accept)).toBe(true);
			}),
	);
});

describe("the size of a file", () => {
	const sizeOf = (project: Project, filename: string) =>
		Effect.gen(function* () {
			const { service, log } = yield* backend({}, [project]);
			const manifest = (yield* service.packument("requests", INDEX)).versions["2.32.3"];
			const dist = manifest?.dists.find((file) => file.filename === filename);
			if (manifest === undefined || dist === undefined || service.size === undefined)
				throw new Error(`${filename} is not on the page`);
			const size = yield* service.size(manifest, dist, INDEX);
			return { size, given: dist.size, log: log.slice(1), url: dist.tarball };
		});

	it.effect("is the page's, with nothing asked", () =>
		Effect.gen(function* () {
			const { size, given, log } = yield* sizeOf(recorded("requests"), WHEEL_NAME);
			expect.soft(size).toBe(64_928);
			expect.soft(given).toBe(64_928);
			expect.soft(log).toEqual([]);
		}),
	);

	it.effect("is read from a one-byte range for a file an HTML page lists", () =>
		Effect.gen(function* () {
			const { size, given, log } = yield* sizeOf(recordedHtml("requests"), WHEEL_NAME);
			expect.soft(given).toBeUndefined();
			expect.soft(size).toBe(64_928);
			expect.soft(log).toEqual([`${WHEEL} bytes=0-0`]);
		}),
	);

	it.effect("is read from a one-byte range where the page gives none", () =>
		Effect.gen(function* () {
			const { size, given, log, url } = yield* sizeOf(
				withoutSizes(recorded("requests")),
				WHEEL_NAME,
			);
			expect.soft(given).toBeUndefined();
			expect.soft(size).toBe(64_928);
			expect.soft(log).toEqual([`${url} bytes=0-0`]);
		}),
	);
});

describe("a size probe whose body never starts", () => {
	// Run on the live clock: the timeout that ends the wait is real time.
	it("answers from its headers within the request timeout", async () => {
		const filename = "demo-1.0-cp312-cp312-win_amd64.whl";
		const client = HttpClient.make((request) =>
			Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					new Response(new ReadableStream({ start: () => {} }), {
						status: 206,
						headers: { "content-range": "bytes 0-0/9" },
					}),
				),
			),
		);
		const dist = { tarball: `https://files.test/${filename}`, filename, hashes: [] };
		const size = await Effect.runPromise(
			makeBackend({ indexes: [INDEX], retries: 0, requestTimeoutMs: 50 }).pipe(
				Effect.flatMap(
					(service) =>
						service.size?.(
							{
								name: "demo",
								version: "1.0",
								edges: [],
								metadata: {},
								dists: [dist],
							},
							dist,
							INDEX,
						) ?? Effect.succeed(undefined),
				),
				Effect.provideService(HttpClient.HttpClient, client),
			),
		);
		expect(size).toBe(9);
	});
});

describe("a size probe that gets no size", () => {
	it("asks once for a file however often it is asked about", async () => {
		const filename = "demo-1.0-cp312-cp312-win_amd64.whl";
		const asked: Array<string> = [];
		// A ranged answer whose Content-Range a page cannot read.
		const client = HttpClient.make((request, url) => {
			asked.push(url.href);
			return Effect.succeed(
				HttpClientResponse.fromWeb(request, new Response("x", { status: 206 })),
			);
		});
		const dist = { tarball: `https://files.test/${filename}`, filename, hashes: [] };
		const manifest: PackageManifest = {
			name: "demo",
			version: "1.0",
			edges: [],
			metadata: {},
			dists: [dist],
		};
		const sizes = await Effect.runPromise(
			makeBackend({ indexes: [INDEX], retries: 0 }).pipe(
				Effect.flatMap((service) =>
					Effect.forEach([1, 2], () =>
						service.size === undefined
							? Effect.succeed(undefined)
							: service.size(manifest, dist, INDEX),
					),
				),
				Effect.provideService(HttpClient.HttpClient, client),
			),
		);
		expect.soft(sizes).toEqual([undefined, undefined]);
		expect.soft(asked).toEqual([dist.tarball]);
	});
});
