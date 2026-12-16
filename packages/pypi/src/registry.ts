import type { NonEmptyReadonlyArray } from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import type {
	BuildRequirements,
	BundlerError,
	DistHash,
	FileMetadata,
	PackageDist,
	PackageManifest,
} from "@packall/core";
import {
	AuthenticationError,
	connectTimeoutFor,
	IntegrityError,
	PackageNotFoundError,
	Registry,
	RegistryResponseError,
	RegistryResponseUnavailableError,
	RegistryUnreachableError,
	TransportFailureVisibility,
	verifyIntegrity,
} from "@packall/core";
import { readHtmlPage } from "./html-page.js";
import { buildRequirementsOf } from "./metadata/build-system.js";
import type { PypiEdgeMetadata } from "./metadata/core-metadata.js";
import { readCoreMetadata } from "./metadata/core-metadata.js";
import { readPyproject, readSdistMetadata } from "./metadata/sdist.js";
import type { ByteRange, ReadRange, Slice, ZipEntry } from "./metadata/zip.js";
import { readZipEntry, tailLengthFor } from "./metadata/zip.js";
import { normalizeName } from "./names.js";
import type { PypiPackument } from "./project-page.js";
import { parseProjectPage } from "./project-page.js";

/** The index a run asks when it names none. */
export const DEFAULT_INDEX = "https://pypi.org/simple/";

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/** The media type of a PEP 691 JSON page. */
export const SIMPLE_JSON = "application/vnd.pypi.simple.v1+json";

/** The media type of a PEP 503 HTML page. `text/html` is its alias. */
const SIMPLE_HTML = "application/vnd.pypi.simple.v1+html";

// The `Accept` the spec's own client sends. It stays a CORS-safelisted value, under 128 bytes
// with no byte the Fetch standard calls unsafe, so a page asks for a project without a preflight.
const PAGE_ACCEPT = `${SIMPLE_JSON}, ${SIMPLE_HTML};q=0.2, text/html;q=0.01`;

export type PypiRegistryOptions = {
	/**
	 * The Simple API indexes to ask for a project, in order. The engine asks
	 * the first, and the ones after it only when the run allows a fallback.
	 * Defaults to `DEFAULT_INDEX` alone.
	 */
	readonly indexes?: ReadonlyArray<string> | undefined;
	/** Deadline for response headers, in milliseconds. Defaults to 10,000. */
	readonly requestTimeoutMs?: number | undefined;
	/** Defaults to the lower of `requestTimeoutMs` and the default preflight ceiling. */
	readonly preflightTimeoutMs?: number | undefined;
	/** Attempts after the first for a failure worth repeating. Defaults to 3. */
	readonly retries?: number | undefined;
	/**
	 * Extra headers sent on every request, e.g. a proxy's required header or a
	 * `user-agent`. The backend names no `user-agent` of its own, so without one
	 * a request carries whatever the `HttpClient` adds. `accept` and `range`, in
	 * any case, are ignored: they stay the backend's, since reading the answer
	 * depends on them.
	 */
	readonly headers?: Readonly<Record<string, string>> | undefined;
	/** Skip the preflight check, for a host where it cannot work. */
	readonly skipPreflight?: boolean | undefined;
	/** Information available when the HTTP client rejects without yielding a response. */
	readonly transportFailureVisibility?: TransportFailureVisibility | undefined;
};

/**
 * The PyPI backend's service. It is a `Registry.Service` whose packuments and
 * edges keep PyPI's own types, so they can be handed straight to
 * `PypiEcosystem`.
 */
export type PypiRegistryService = Omit<
	Registry.Service,
	"packument" | "metadata" | "buildRequirements"
> & {
	readonly packument: (
		packageName: string,
		registry: string,
	) => Effect.Effect<PypiPackument, BundlerError>;
	readonly metadata: (
		manifest: PackageManifest,
		dist: PackageDist,
		registry: string,
	) => Effect.Effect<FileMetadata<PypiEdgeMetadata>, BundlerError>;
	readonly buildRequirements: (
		manifest: PackageManifest,
		dist: PackageDist,
		registry: string,
	) => Effect.Effect<BuildRequirements, BundlerError>;
};

export function indexUrlProblem(value: string) {
	if (!URL.canParse(value)) return "invalid";
	const url = new URL(value);
	if (url.protocol !== "http:" && url.protocol !== "https:") return "invalid";
	return url.username || url.password ? "credentials" : undefined;
}

/** Appends a trailing slash when missing so the project name can be appended. */
export const normalizeIndex = (index: string): string =>
	index.endsWith("/") ? index : `${index}/`;

/** PEP 658 appends `.metadata` to the file URL's path, before any query string. */
const sidecarUrlOf = (raw: string): string => {
	if (!URL.canParse(raw)) return `${raw}.metadata`;
	const parsed = new URL(raw);
	parsed.pathname = `${parsed.pathname}.metadata`;
	parsed.hash = "";
	return parsed.href;
};

/** Which failures are worth another attempt: no answer at all, a 5xx and a 429. */
const isTransient = (error: BundlerError): boolean => {
	switch (error._tag) {
		case "RegistryUnreachableError":
		case "RegistryResponseUnavailableError":
			return true;
		case "RegistryResponseError":
			return error.status === undefined || error.status >= 500 || error.status === 429;
		default:
			return false;
	}
};

/** The Simple API's two formats for a project's page. */
const PageFormat = { Json: "json", Html: "html" } as const;
type PageFormat = (typeof PageFormat)[keyof typeof PageFormat];

const specByFormat = {
	[PageFormat.Json]: "PEP 691",
	[PageFormat.Html]: "PEP 503",
} as const satisfies Record<PageFormat, string>;

/** Why a page's body could not be read, by its format. */
const unreadableByFormat = {
	[PageFormat.Json]: "response was not valid JSON",
	[PageFormat.Html]: "could not read the response body",
} as const satisfies Record<PageFormat, string>;

/** The format a page's media type names, or `undefined` for one the backend does not read. */
const formatOf = (type: string): PageFormat | undefined =>
	type === SIMPLE_JSON
		? PageFormat.Json
		: type === SIMPLE_HTML || type === "text/html"
			? PageFormat.Html
			: undefined;

/**
 * `project`'s page in `format`, as the PEP 691 JSON `parseProjectPage` reads.
 * A relative file URL in HTML is read against the page that answered.
 */
const readPage = (
	response: HttpClientResponse.HttpClientResponse,
	format: PageFormat,
	project: string,
): Effect.Effect<unknown, HttpClientError.HttpClientError> =>
	format === PageFormat.Json
		? response.json
		: Effect.map(response.text, (html) => readHtmlPage(html, project, response.url));

/** The first media type a `Content-Type` header names, without its parameters. */
const mediaType = (response: HttpClientResponse.HttpClientResponse): string =>
	(response.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

const describe = (cause: unknown): string =>
	cause instanceof Error ? cause.message : String(cause);

/** `METADATA` in a wheel: in its one `.dist-info` directory, at the top. */
const WHEEL_METADATA_RE = /^[^/]+\.dist-info\/METADATA$/;

const rangeHeader = (range: ByteRange): string =>
	range._tag === "Suffix" ? `bytes=-${range.length}` : `bytes=${range.start}-${range.end}`;

/** Where a 206 answer's bytes start, from `Content-Range: bytes 100-199/1000`. */
const CONTENT_RANGE_RE = /^bytes\s+(\d+)-\d+\/(?:\d+|\*)$/i;

/**
 * Reads no more than the first chunk of `response`'s body and stops, which
 * releases its connection without downloading the rest: the one byte of a
 * ranged answer, or the start of a whole file from a host that ignores `Range`.
 * A body that does not start within `timeoutMs` is abandoned, since a
 * request's own timeout ends once its headers arrive.
 */
const release = (
	response: HttpClientResponse.HttpClientResponse,
	timeoutMs: number,
): Effect.Effect<void> =>
	response.stream.pipe(
		Stream.take(1),
		Stream.runDrain,
		Effect.timeoutOption(Duration.millis(timeoutMs)),
		Effect.ignore,
	);

/** A file's whole length, from `Content-Range: bytes 0-0/1000`. */
const CONTENT_RANGE_TOTAL_RE = /^bytes\s+\d+-\d+\/(\d+)$/i;

/**
 * A file's whole length, from a ranged answer's `Content-Range` or a whole
 * answer's `Content-Length`, where the one it has gives it.
 */
const lengthOf = (response: HttpClientResponse.HttpClientResponse): number | undefined => {
	const [, total] =
		response.status === 206
			? (CONTENT_RANGE_TOTAL_RE.exec(response.headers["content-range"] ?? "") ?? [])
			: [undefined, response.headers["content-length"]];
	const length = Number(total);
	return total === undefined || total === "" || !Number.isSafeInteger(length)
		? undefined
		: length;
};

/** Reads a core metadata file found in an archive, or says why it was not found. */
const fromEntry = (
	entry: ZipEntry,
	file: string,
	source: "wheel" | "sdist",
): FileMetadata<PypiEdgeMetadata> =>
	entry._tag === "Found"
		? readCoreMetadata(new TextDecoder().decode(entry.bytes), source)
		: { _tag: "Unknown", reason: `its ${file} could not be read: ${entry.reason}` };

/**
 * Whether a failure to read a file's metadata means only that this way of
 * reading it did not work: the file or its sidecar is missing, or the server
 * refused or garbled a byte range. Anything else is the index's to answer for.
 */
const isUnanswered = (error: BundlerError): boolean =>
	error._tag === "PackageNotFoundError" ||
	(error._tag === "RegistryResponseError" && !isTransient(error));

/**
 * Builds the backend for Simple API indexes.
 *
 * A project's page is fetched once per run. The backend asks for PEP 691 JSON
 * and reads PEP 503 HTML where the index answers with it, and refuses any
 * other media type, naming it. A file is downloaded from the URL its page
 * lists. A file's dependencies are read from its PEP 658 sidecar where the
 * page reports one, from a wheel's `METADATA` through byte-range requests, or
 * from an sdist's `PKG-INFO`. The first range asks for no more than the file
 * holds. Where the page gives no file sizes, as an HTML page never does,
 * `size` asks the file's host with a one-byte range. An sdist's build
 * requirements are read from the `pyproject.toml` at its top.
 *
 * A sidecar and a downloaded sdist are checked against the digests the page
 * gives for them before they are read, and a mismatch fails with
 * `IntegrityError`. The part of a wheel a byte range fetches cannot be
 * checked, since the page's digest is of the whole file.
 */
export const make = (
	options: PypiRegistryOptions = {},
): Effect.Effect<PypiRegistryService, never, HttpClient.HttpClient | Digest.Digest> =>
	Effect.gen(function* () {
		const digest = yield* Digest.Digest;
		// File hosts, and indexes that proxy one, answer with redirects. Effect's
		// implementation drops `authorization` when one crosses origins.
		const client = HttpClient.followRedirects(yield* HttpClient.HttpClient);
		const [given, ...others] = (options.indexes ?? []).map(normalizeIndex);
		const candidates: NonEmptyReadonlyArray<string> = [given ?? DEFAULT_INDEX, ...others];
		const [first] = candidates;
		const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
		const preflightTimeoutMs =
			options.preflightTimeoutMs ?? connectTimeoutFor(requestTimeoutMs);
		const visibility =
			options.transportFailureVisibility ?? TransportFailureVisibility.Detailed;
		const retry = Schedule.exponential(Duration.millis(400)).pipe(
			Schedule.upTo({ times: Math.max(0, options.retries ?? 3) }),
		);

		// A `range` left in would cut short every read that needs the whole file.
		const extraHeaders = Object.fromEntries(
			Object.entries(options.headers ?? {}).filter(
				([name]) => !["accept", "range"].includes(name.toLowerCase()),
			),
		);

		const get = (
			url: string,
			registry: string,
			accept: string,
			packageName: string,
			range?: ByteRange,
		): Effect.Effect<HttpClientResponse.HttpClientResponse, BundlerError> =>
			client
				.get(url, {
					headers: {
						...extraHeaders,
						accept,
						...(range === undefined ? {} : { range: rangeHeader(range) }),
					},
				})
				.pipe(
					Effect.mapError((cause): BundlerError =>
						visibility === TransportFailureVisibility.Opaque
							? new RegistryResponseUnavailableError(registry, packageName, {
									cause,
								})
							: new RegistryUnreachableError(registry, describe(cause), { cause }),
					),
					Effect.flatMap(
						(
							response,
						): Effect.Effect<HttpClientResponse.HttpClientResponse, BundlerError> => {
							const { status } = response;
							if (status === 404) {
								return Effect.fail(new PackageNotFoundError(packageName, registry));
							}
							if (status === 401 || status === 403) {
								const error = new AuthenticationError(
									registry,
									status,
									packageName,
								);
								error.message +=
									"\n  Use an approved Simple API index that allows access without authentication.";
								return Effect.fail(error);
							}
							if (status < 200 || status >= 300) {
								return Effect.fail(
									new RegistryResponseError(url, `HTTP ${status}`, { status }),
								);
							}
							return Effect.succeed(response);
						},
					),
					Effect.timeoutOrElse({
						duration: Duration.millis(requestTimeoutMs),
						orElse: () =>
							Effect.fail(
								new RegistryUnreachableError(
									registry,
									`request timed out after ${requestTimeoutMs}ms`,
									{ timeoutMs: requestTimeoutMs },
								),
							),
					}),
				);

		// By URL, so a project is read once however many specs name it.
		const cache = new Map<string, PypiPackument>();
		// The files whose page reported a PEP 658 sidecar, by URL, with its digests.
		const sidecars = new Map<string, ReadonlyArray<DistHash>>();
		// The length of each file whose page gives one, by URL.
		const sizes = new Map<string, number>();
		// The files a probe got no size for, by URL, so a plan run again does not ask again.
		const unanswered = new Set<string>();

		const packument = (
			packageName: string,
			registry: string,
		): Effect.Effect<PypiPackument, BundlerError> =>
			Effect.gen(function* () {
				const url = `${registry}${normalizeName(packageName)}/`;
				const cached = cache.get(url);
				if (cached !== undefined) return cached;

				// Only the request is repeated. A page the backend cannot read reads the
				// same way however often it is fetched.
				const response = yield* get(url, registry, PAGE_ACCEPT, packageName).pipe(
					Effect.retry({ while: isTransient, schedule: retry }),
				);
				const result = yield* Effect.gen(function* () {
					const type = mediaType(response);
					const format = formatOf(type);
					if (format === undefined) {
						return yield* Effect.fail(
							new RegistryResponseError(
								url,
								`the index answered with ${type || "no media type"}, and only PEP 691 JSON and PEP 503 HTML are read`,
							),
						);
					}

					const body = yield* readPage(response, format, packageName).pipe(
						Effect.mapError(
							(cause): BundlerError =>
								new RegistryResponseError(url, unreadableByFormat[format], {
									cause,
								}),
						),
					);
					// A relative file URL is read against the page that answered, which
					// a redirect can move away from the one asked for.
					const page = parseProjectPage(body, response.url);
					switch (page._tag) {
						case "Read":
							for (const [file, hashes] of page.sidecars) sidecars.set(file, hashes);
							for (const [file, size] of page.sizes) sizes.set(file, size);
							return page.packument;
						case "Malformed":
							return yield* Effect.fail(
								new RegistryResponseError(
									url,
									`response is not a ${specByFormat[format]} project page`,
								),
							);
						case "UnsupportedVersion": {
							const version = page.version.replaceAll(
								/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu,
								// Keep URLs separate for redaction without leaving a space before @.
								(control) => (/\s/u.test(control) ? " \ufffd" : "\ufffd"),
							);
							return yield* Effect.fail(
								new RegistryResponseError(
									url,
									`the page is Simple API ${version}, and only 1.x is read`,
								),
							);
						}
					}
				});

				cache.set(url, result);
				return result;
			});

		/** The body of `url`, or of the part of it `range` names, with the response. */
		const fetchBytes = (
			url: string,
			registry: string,
			packageName: string,
			range?: ByteRange,
		) =>
			get(url, registry, "application/octet-stream, */*", packageName, range).pipe(
				Effect.flatMap((response) =>
					response.arrayBuffer.pipe(
						Effect.map((buffer) => ({ response, bytes: new Uint8Array(buffer) })),
						Effect.mapError(
							(cause): BundlerError =>
								new RegistryResponseError(url, "could not read the response body", {
									cause,
								}),
						),
					),
				),
				Effect.retry({ while: isTransient, schedule: retry }),
			);

		/** Fetches part of `url`, placed in the file by `Content-Range` when the server sends part. */
		const rangeOf =
			(url: string, registry: string, packageName: string): ReadRange =>
			(range) =>
				Effect.flatMap(
					fetchBytes(url, registry, packageName, range),
					({ response, bytes }): Effect.Effect<Slice, BundlerError> => {
						if (response.status !== 206) return Effect.succeed({ offset: 0, bytes });
						const [, start] =
							CONTENT_RANGE_RE.exec(response.headers["content-range"] ?? "") ?? [];
						return start === undefined
							? Effect.fail(
									new RegistryResponseError(
										url,
										"a partial answer named no byte range",
										{ status: response.status },
									),
								)
							: Effect.succeed({ offset: Number(start), bytes });
					},
				);

		// What building each sdist needs, by URL, read from bytes already checked.
		const builds = new Map<string, BuildRequirements>();
		const rememberBuild = (dist: PackageDist, bytes: Uint8Array<ArrayBuffer>) =>
			Effect.map(readPyproject(dist.filename, bytes), (entry) => {
				const requirements = buildRequirementsOf(entry);
				builds.set(dist.tarball, requirements);
				return requirements;
			});

		/**
		 * Fails with `IntegrityError` when `bytes` do not match `hashes`, the
		 * digests the page gives for `filename` of `manifest`. Without one it can
		 * check, they are read unchecked.
		 */
		const checked = (
			bytes: Uint8Array,
			hashes: ReadonlyArray<DistHash>,
			manifest: PackageManifest,
			filename: string,
		) =>
			verifyIntegrity(bytes, hashes).pipe(
				Effect.provideService(Digest.Digest, digest),
				Effect.flatMap((result) =>
					result._tag === "Mismatch"
						? Effect.fail(
								new IntegrityError(
									manifest.name,
									manifest.version,
									result.expected,
									result.actual,
									filename,
								),
							)
						: Effect.void,
				),
			);

		/**
		 * A file's length, from the page where it gives one, and otherwise from
		 * the `Content-Range` of a one-byte ranged request, or the `Content-Length`
		 * of a whole answer from a host that ignores `Range`, whose body is not read
		 * past its first chunk.
		 */
		const size = (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		): Effect.Effect<number | undefined, BundlerError> =>
			Effect.gen(function* () {
				const known = dist.size ?? sizes.get(dist.tarball);
				if (known !== undefined) return known;
				if (unanswered.has(dist.tarball)) return undefined;
				const response = yield* get(
					dist.tarball.replace(/#.*$/, ""),
					registry,
					"application/octet-stream, */*",
					manifest.name,
					{ _tag: "Span", start: 0, end: 0 },
				).pipe(Effect.retry({ while: isTransient, schedule: retry }));
				const length = lengthOf(response);
				yield* release(response, requestTimeoutMs);
				if (length === undefined) unanswered.add(dist.tarball);
				else sizes.set(dist.tarball, length);
				return length;
			});

		/**
		 * What one file says about its version's dependencies, read the cheapest
		 * way the index allows: its PEP 658 sidecar where the page reports one;
		 * for a wheel without one, `METADATA` through a ranged read of its ZIP
		 * directory; for an sdist, `PKG-INFO` from the downloaded file.
		 */
		const metadata = (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		): Effect.Effect<FileMetadata<PypiEdgeMetadata>, BundlerError> =>
			Effect.gen(function* () {
				const url = dist.tarball.replace(/#.*$/, "");
				const source = dist.filename.toLowerCase().endsWith(".whl") ? "wheel" : "sdist";

				const sidecarHashes = sidecars.get(dist.tarball);
				if (sidecarHashes !== undefined) {
					const sidecar = yield* fetchBytes(
						sidecarUrlOf(url),
						registry,
						manifest.name,
					).pipe(
						Effect.map(({ bytes }): Uint8Array | undefined => bytes),
						// A sidecar the page reports and the host does not serve leaves the
						// file itself to read.
						Effect.catchIf(isUnanswered, () => Effect.succeed(undefined)),
					);
					if (sidecar !== undefined) {
						yield* checked(
							sidecar,
							sidecarHashes,
							manifest,
							`${dist.filename}.metadata`,
						);
						return readCoreMetadata(new TextDecoder().decode(sidecar), source);
					}
				}

				if (source === "wheel") {
					const entry = yield* readZipEntry(
						rangeOf(url, registry, manifest.name),
						(name) => WHEEL_METADATA_RE.test(name),
						// files.pythonhosted.org answers a suffix longer than the file
						// with 416, where RFC 9110 serves the whole file, and sends no
						// CORS headers with it, so a browser sees only a failed fetch.
						// A page that gives no size, as an HTML page never does, leaves
						// the host to say it. A host that refuses the probe may still
						// serve the end, so the read goes on without a size.
						tailLengthFor(
							yield* size(manifest, dist, registry).pipe(
								Effect.catchIf(isUnanswered, () => Effect.succeed(undefined)),
							),
						),
					);
					return fromEntry(entry, "METADATA", source);
				}

				const { bytes } = yield* fetchBytes(url, registry, manifest.name);
				yield* checked(bytes, dist.hashes, manifest, dist.filename);
				const { pkgInfo, pyproject } = yield* readSdistMetadata(dist.filename, bytes);
				builds.set(dist.tarball, buildRequirementsOf(pyproject));
				return fromEntry(pkgInfo, "PKG-INFO", source);
			}).pipe(
				Effect.catchIf(isUnanswered, (error) =>
					Effect.succeed<FileMetadata<PypiEdgeMetadata>>({
						_tag: "Unknown",
						reason: error.message,
					}),
				),
			);

		/**
		 * What building an sdist needs, from the `[build-system].requires` of
		 * the `pyproject.toml` at its top, once the downloaded file is checked
		 * against the digests the page gives. An sdist the walk downloaded for
		 * its `PKG-INFO` is not downloaded again.
		 */
		const buildRequirements = (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		): Effect.Effect<BuildRequirements, BundlerError> =>
			Effect.gen(function* () {
				const known = builds.get(dist.tarball);
				if (known !== undefined) return known;
				const { bytes } = yield* fetchBytes(
					dist.tarball.replace(/#.*$/, ""),
					registry,
					manifest.name,
				);
				yield* checked(bytes, dist.hashes, manifest, dist.filename);
				return yield* rememberBuild(dist, bytes);
			});

		const download = (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		): Effect.Effect<Uint8Array, BundlerError> =>
			Effect.map(fetchBytes(dist.tarball, registry, manifest.name), ({ bytes }) => bytes);

		// Any HTTP answer shows the host is reachable. HEAD keeps the check cheap
		// on an index whose root page lists every project it holds.
		const preflight: Effect.Effect<void, BundlerError> =
			options.skipPreflight === true
				? Effect.void
				: client.head(first, { headers: extraHeaders }).pipe(
						Effect.mapError(
							(cause): BundlerError =>
								new RegistryUnreachableError(first, describe(cause), { cause }),
						),
						Effect.flatMap((response) =>
							response.status >= 500
								? Effect.fail(
										new RegistryUnreachableError(
											first,
											`index returned HTTP ${response.status}`,
										),
									)
								: Effect.void,
						),
						Effect.timeoutOrElse({
							duration: Duration.millis(preflightTimeoutMs),
							orElse: () =>
								Effect.fail(
									new RegistryUnreachableError(
										first,
										`no response within ${preflightTimeoutMs}ms`,
										{ timeoutMs: preflightTimeoutMs },
									),
								),
						}),
					);

		return {
			kind: "pypi",
			candidates: () => candidates,
			preflight,
			packument,
			metadata,
			buildRequirements,
			download,
			size,
		};
	});

/**
 * Provides `Registry` backed by Simple API indexes.
 *
 * Requires an `HttpClient` and `Digest`, which the host supplies.
 */
export const layer = (
	options: PypiRegistryOptions = {},
): Layer.Layer<Registry, never, HttpClient.HttpClient | Digest.Digest> =>
	Layer.effect(Registry)(make(options));
