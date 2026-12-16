import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import type { BundlerError, FileMetadata, PackageDist, PackageManifest } from "@packall/core";
import {
	AuthenticationError,
	PackageNotFoundError,
	Registry,
	RegistryResponseError,
	RegistryResponseUnavailableError,
	RegistryUnreachableError,
	TransportFailureVisibility,
} from "@packall/core";
import { packagePath } from "./layout.js";
import { authorizationHeader, credentialsFor, nerfDart } from "./npmrc/credentials.js";
import { emptyNpmrc } from "./npmrc/parse.js";
import { normalizeRegistry } from "./npmrc/registry.js";
import type { NpmrcConfig } from "./npmrc/types.js";
import type { NpmPackument } from "./packument.js";
import { parsePackument } from "./packument.js";
import type { RegistryEntry } from "./registries.js";
import { registryCandidates } from "./registries.js";
import type { RetryPolicy } from "./retry.js";
import { defaultRetryPolicy, retrying } from "./retry.js";
import { DEFAULT_REQUEST_TIMEOUT, preflightTimeoutFor, withTimeout } from "./timeouts.js";
import { describeTransport, transportHint } from "./transport-failure.js";

export type NpmRegistryOptions = {
	/**
	 * Registries named for this run, ahead of anything in `.npmrc`. A `Scope`
	 * entry is asked first for its scope, a `CatchAll` entry replaces every
	 * registry `.npmrc` names, and a `Default` entry replaces only the default
	 * registry, so a `@scope:registry` line still applies.
	 */
	readonly registries?: ReadonlyArray<RegistryEntry> | undefined;
	/** Parsed `.npmrc` contents, used for per-scope registries and credentials. */
	readonly npmrc?: NpmrcConfig | undefined;
	/** Deadline for response headers, in milliseconds. Defaults to 10,000. */
	readonly requestTimeoutMs?: number | undefined;
	/** Defaults to the lower of `requestTimeoutMs` and the default preflight ceiling. */
	readonly preflightTimeoutMs?: number | undefined;
	readonly retry?: RetryPolicy | undefined;
	/**
	 * Extra headers sent on every request, e.g. a proxy's required header or a
	 * `user-agent`. The backend names no `user-agent` of its own, so without one
	 * a request carries whatever the `HttpClient` adds.
	 */
	readonly headers?: Readonly<Record<string, string>> | undefined;
	/**
	 * Derive tarball URLs from the answering registry's base URL and the
	 * package's name and version. Off by default. Useful when a proxy advertises
	 * URLs its clients cannot use, even when those URLs share its origin.
	 */
	readonly rewriteTarballHost?: boolean | undefined;
	/**
	 * Ask the registry a tarball's size, with a one-byte ranged request, when
	 * the size threshold needs it. On by default. Turn it off where the answer's
	 * `Content-Range` cannot be read, as a page cannot read it from
	 * `registry.npmjs.org`, and the run counts each tarball at its bound.
	 */
	readonly probeSizes?: boolean | undefined;
	/** Disable the root probe when the host cannot distinguish a rejected root request from an unreachable registry. */
	readonly skipPreflight?: boolean | undefined;
	/** Information available when the HTTP client rejects without yielding a response. */
	readonly transportFailureVisibility?: TransportFailureVisibility | undefined;
};

/** npm's abbreviated packument — far smaller, and includes os/cpu/libc. */
const PACKUMENT_ACCEPT = "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";

const TARBALL_ACCEPT = "application/octet-stream, */*";

/** `@scope/name` -> `@scope%2fname`, which is how the registry addresses it. */
export const encodePackageName = (name: string): string =>
	name.startsWith("@") ? name.replace("/", "%2f") : encodeURIComponent(name);

/** Which failures are worth another attempt. */
export const isTransient = (error: BundlerError): boolean => {
	switch (error._tag) {
		case "RegistryUnreachableError":
		case "RegistryResponseUnavailableError":
			// Definite connection failures, and opaque ones that may be connection-level.
			return true;
		case "RegistryResponseError":
			// 5xx and 429 are the server telling us to come back. Everything else is
			// a considered answer we should not argue with.
			return error.status === undefined || error.status >= 500 || error.status === 429;
		default:
			// 404s, auth failures and integrity mismatches are permanent. Retrying
			// them only makes a clear error slow to appear.
			return false;
	}
};

/**
 * Uses the advertised URL verbatim unless rewriting is enabled. Rewriting
 * uses the answering registry's base path, even when the origins match.
 */
export const tarballUrl = (
	manifest: Pick<PackageManifest, "name" | "version">,
	dist: PackageDist,
	registry: string,
	rewriteHost: boolean,
): string =>
	rewriteHost
		? `${normalizeRegistry(registry)}${packagePath(manifest.name, manifest.version)}`
		: dist.tarball;

/**
 * The npm backend's service. It is a `Registry.Service` whose packuments keep
 * npm's own metadata types, so one can be handed straight to `NpmEcosystem`.
 */
export type NpmRegistryService = Omit<Registry.Service, "packument"> & {
	readonly packument: (
		packageName: string,
		registry: string,
	) => Effect.Effect<NpmPackument, BundlerError>;
};

export const make = (
	options: NpmRegistryOptions = {},
): Effect.Effect<NpmRegistryService, never, HttpClient.HttpClient> =>
	Effect.gen(function* () {
		// Redirects are followed, and this is not optional in practice: GitLab and
		// GitHub Packages both answer a tarball request with a 302 into object
		// storage. Neither Effect's client nor undici follows one unless asked, so
		// without this a package hosted on either fails with `HTTP 302` — a
		// "considered answer" that is not retried, correctly, because the answer
		// was fine and we were not listening.
		//
		// It has to be Effect's own implementation rather than a hand-rolled loop:
		// it drops `authorization` when the redirect crosses origins, which is both
		// a leak that would otherwise send a registry token to Google or AWS, and a
		// hard failure — a pre-signed URL rejects a request carrying a second
		// authentication mechanism.
		const client = HttpClient.followRedirects(yield* HttpClient.HttpClient);
		const npmrc = options.npmrc ?? emptyNpmrc;
		const requestTimeout = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT;
		const preflightTimeout = preflightTimeoutFor(options, requestTimeout);
		const retryPolicy = options.retry ?? defaultRetryPolicy;
		const transportFailureVisibility =
			options.transportFailureVisibility ?? TransportFailureVisibility.Detailed;

		const candidates = (packageName: string) =>
			registryCandidates(options.registries ?? [], npmrc, packageName);

		// The registry of a package with no scope, which is where the preflight
		// check goes.
		const [baseRegistry] = candidates("");

		const requestFailure = (
			registry: string,
			packageName: string,
			cause: unknown,
		): BundlerError =>
			transportFailureVisibility === TransportFailureVisibility.Opaque
				? new RegistryResponseUnavailableError(registry, packageName, { cause })
				: unreachable(registry, cause);

		const headersFor = (registry: string, accept: string): Record<string, string> => {
			const headers: Record<string, string> = {
				accept,
				...options.headers,
			};
			// The single point where a credential becomes a plain string. From
			// here Effect's `Headers` redaction covers it — `authorization` is in
			// its default redacted-name list — so it does not resurface in logs,
			// traces or a serialized request.
			const authorization = authorizationHeader(credentialsFor(npmrc, registry));
			if (authorization !== undefined) {
				headers["authorization"] = Redacted.value(authorization);
			}
			return headers;
		};

		/**
		 * One HTTP GET, timed out and mapped into our error vocabulary.
		 *
		 * Both the return type and the `flatMap` callback are annotated
		 * deliberately. The callback has four branches failing with four different
		 * error classes; left to infer, TypeScript produces a *union of Effect
		 * types* rather than one Effect with a union in its error channel, then
		 * tries to unify against the first member and reports a mismatch. Naming
		 * `BundlerError` up front collapses the branches into one type.
		 */
		const get = (
			url: string,
			registry: string,
			accept: string,
			context: {
				readonly packageName?: string | undefined;
				readonly range?: string | undefined;
			},
		): Effect.Effect<HttpClientResponse.HttpClientResponse, BundlerError> =>
			withTimeout(
				client
					.get(url, {
						headers: {
							...headersFor(registry, accept),
							...(context.range === undefined ? {} : { range: context.range }),
						},
					})
					.pipe(
						Effect.mapError((cause): BundlerError =>
							context.packageName === undefined
								? unreachable(registry, cause)
								: requestFailure(registry, context.packageName, cause),
						),
						Effect.flatMap(
							(
								response,
							): Effect.Effect<
								HttpClientResponse.HttpClientResponse,
								BundlerError
							> => {
								const status = response.status;

								// Only a 404 says the registry does not know the package, which
								// is what lets a fallback ask the next one. A 405 refuses the
								// request and says nothing about the name.
								if (status === 404 && context.packageName !== undefined) {
									return Effect.fail(
										new PackageNotFoundError(context.packageName, registry),
									);
								}
								if (status === 401 || status === 403) {
									const error = new AuthenticationError(
										registry,
										status,
										context.packageName,
									);
									error.message +=
										"\n  Add credentials to your .npmrc, e.g.\n" +
										`    ${nerfDart(registry)}:_authToken=\${NPM_TOKEN}`;
									return Effect.fail(error);
								}
								if (status < 200 || status >= 300) {
									return Effect.fail(
										new RegistryResponseError(url, `HTTP ${status}`, {
											status,
										}),
									);
								}
								return Effect.succeed(response);
							},
						),
					),
				requestTimeout,
				() =>
					new RegistryUnreachableError(
						registry,
						`request timed out after ${requestTimeout}ms`,
						{
							timeoutMs: requestTimeout,
						},
					),
			);

		/**
		 * Packument cache, by URL: two registries may hold one name.
		 *
		 * The dependency walk asks for the same handful of ubiquitous packages
		 * over and over; without this, `tslib` would be fetched once per dependent.
		 */
		const cache = new Map<string, NpmPackument>();

		const packument = (
			packageName: string,
			registry: string,
		): Effect.Effect<NpmPackument, BundlerError> =>
			Effect.gen(function* () {
				const url = `${registry}${encodePackageName(packageName)}`;
				const cached = cache.get(url);
				if (cached !== undefined) return cached;

				const result = yield* retrying(
					Effect.gen(function* () {
						const response = yield* get(url, registry, PACKUMENT_ACCEPT, {
							packageName,
						});

						// Only a complete body makes a malformed response permanent.
						const text = yield* response.text.pipe(
							Effect.mapError(
								(cause): BundlerError =>
									new RegistryResponseError(
										url,
										"could not read the response body",
										{ cause },
									),
							),
						);

						const body = yield* Effect.try({
							try: (): unknown => JSON.parse(text),
							catch: (cause): BundlerError =>
								new RegistryResponseError(url, "response was not valid JSON", {
									status: response.status,
									cause,
								}),
						});

						const parsed = parsePackument(packageName, body);
						if (parsed === null) {
							return yield* Effect.fail(
								new RegistryResponseError(
									url,
									"response is not a valid packument",
									{ status: response.status },
								),
							);
						}
						return parsed;
					}),
					{ policy: retryPolicy, isTransient },
				);

				cache.set(url, result);
				return result;
			});

		const download = (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		): Effect.Effect<Uint8Array, BundlerError> =>
			Effect.gen(function* () {
				const url = tarballUrl(
					manifest,
					dist,
					registry,
					options.rewriteTarballHost === true,
				);

				return yield* retrying(
					Effect.gen(function* () {
						const response = yield* get(url, registry, TARBALL_ACCEPT, {
							packageName: manifest.name,
						});
						const buffer = yield* response.arrayBuffer.pipe(
							Effect.mapError(
								(cause): BundlerError =>
									new RegistryResponseError(
										url,
										"could not read the response body",
										{ cause },
									),
							),
						);
						return new Uint8Array(buffer);
					}),
					{ policy: retryPolicy, isTransient },
				);
			});

		// By URL, so a tarball is asked about once however often a run is planned.
		const sizes = new Map<string, number | undefined>();

		/**
		 * A tarball's length, from the `Content-Range` of a one-byte ranged
		 * request, or the `Content-Length` of a whole answer from a registry
		 * that ignores `Range`, reading no more of the body than its first chunk.
		 */
		const size = (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		): Effect.Effect<number | undefined, BundlerError> =>
			Effect.gen(function* () {
				const url = tarballUrl(
					manifest,
					dist,
					registry,
					options.rewriteTarballHost === true,
				);
				if (sizes.has(url)) return sizes.get(url);
				const response = yield* get(url, registry, TARBALL_ACCEPT, {
					packageName: manifest.name,
					range: "bytes=0-0",
				});
				const length = lengthOf(response);
				yield* release(response, requestTimeout);
				sizes.set(url, length);
				return length;
			});

		const preflight: Effect.Effect<void, BundlerError> =
			options.skipPreflight === true
				? Effect.void
				: withTimeout(
						client.get(baseRegistry, { headers: headersFor(baseRegistry, "*/*") }).pipe(
							Effect.mapError((cause): BundlerError =>
								unreachable(baseRegistry, cause),
							),
							Effect.flatMap((response) =>
								// Some registries return 404 at the root. Report auth failures on
								// the package request, where the error can name the package.
								response.status >= 500
									? Effect.fail(
											new RegistryUnreachableError(
												baseRegistry,
												`registry returned HTTP ${response.status}`,
											),
										)
									: Effect.void,
							),
						),
						preflightTimeout,
						() =>
							new RegistryUnreachableError(
								baseRegistry,
								`no response within ${preflightTimeout}ms`,
								{ timeoutMs: preflightTimeout },
							),
					);

		return {
			kind: "npm",
			candidates,
			preflight,
			packument,
			metadata: edgesOfManifest,
			download,
			// Left out where it cannot be read, so the engine asks nothing.
			size: options.probeSizes === false ? undefined : size,
		};
	});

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

/** The total a `Content-Range` names: `4741809` in `bytes 0-0/4741809`. */
const CONTENT_RANGE_TOTAL_RE = /^bytes\s+\d+-\d+\/(\d+)$/i;

/** The file's whole length, as a ranged or a whole answer gives it, where it gives one. */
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

/** A packument lists every version's dependencies, so a file adds nothing to them. */
const edgesOfManifest = (manifest: PackageManifest): Effect.Effect<FileMetadata> =>
	Effect.succeed({ _tag: "Read", edges: manifest.edges });

/**
 * Provides `Registry` backed by the npm protocol.
 *
 * Requires an `HttpClient`; the CLI supplies the Undici-backed Node one.
 */
export const layer = (
	options: NpmRegistryOptions = {},
): Layer.Layer<Registry, never, HttpClient.HttpClient> => Layer.effect(Registry)(make(options));

/**
 * A connection-level failure, reported as the thing that actually failed.
 *
 * The detail is worked out once and then used twice — the hint is chosen *from*
 * the description, so the two cannot disagree about which failure this was.
 */
const unreachable = (registry: string, cause: unknown): RegistryUnreachableError => {
	const detail = describeTransport(cause);
	return new RegistryUnreachableError(registry, detail, {
		cause,
		hint: transportHint(detail),
	});
};
