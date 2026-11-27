import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";

import type { BundlerError, Resolution } from "@packall/core";
import {
	AuthenticationError,
	defaultResolveOptions,
	layerSilentProgress,
	makeEcosystems,
	NoMatchingVersionsError,
	PackageNotFoundError,
	layerRegistries,
	parseSpec,
	Registries,
	RegistryResponseError,
	RegistryUnreachableError,
	resolve,
} from "@packall/core";
import { NpmEcosystem } from "../src/ecosystem.js";
import { parseNpmrc } from "../src/npmrc/parse.js";
import type { RegistryEntry } from "../src/registries.js";
import {
	formatRegistryEntry,
	parseRegistryEntry,
	registryCandidates,
	unaskedEntries,
} from "../src/registries.js";
import type { NpmRegistryOptions } from "../src/registry.js";
import { layer } from "../src/registry.js";
import { noRetry } from "../src/retry.js";
import { DEFAULT_REQUEST_TIMEOUT } from "../src/timeouts.js";
import { defined } from "./defined.js";

const MIRROR = "https://mirror.example/";
const OTHER = "https://other.example/";
const ACME = "https://npm.acme.example/";
const ACME_2 = "https://npm2.acme.example/";
const RC = "https://rc.example/";
const RC_ACME = "https://rc-acme.example/";

const entry = (text: string): RegistryEntry => Result.getOrThrow(parseRegistryEntry(text));

describe("parseRegistryEntry", () => {
	it.each([
		["https://mirror.example", { _tag: "Default", url: MIRROR }],
		["https://mirror.example/a=b", { _tag: "Default", url: `${MIRROR}a=b/` }],
		["@acme=https://npm.acme.example", { _tag: "Scope", scope: "@acme", url: ACME }],
		["*=https://mirror.example", { _tag: "CatchAll", url: MIRROR }],
		["all=https://mirror.example", { _tag: "CatchAll", url: MIRROR }],
	] as const)("reads %s", (text, expected) => {
		expect(parseRegistryEntry(text)).toEqual(Result.succeed(expected));
	});

	it.each([
		["mirror.example", '"mirror.example" is not an http or https URL'],
		["pypi:https://pypi.example/simple", "is not an http or https URL"],
		["*=ftp://mirror.example", '"ftp://mirror.example" is not an http or https URL'],
		["@acme=", '"" is not an http or https URL'],
		["@acme/ui=https://npm.acme.example", '"@acme/ui" is not a scope'],
		["@=https://npm.acme.example", '"@" is not a scope'],
	])("refuses %s", (text, reason) => {
		expect(parseRegistryEntry(text)).toEqual(Result.fail(expect.stringContaining(reason)));
	});

	it.prop(
		"reads back what formatRegistryEntry writes",
		{
			target: Schema.Literals(["", "*", "all", "@acme", "@my-org"]),
			space: Schema.Literals(["", " "]),
			protocol: Schema.Literals(["http", "https"]),
			host: Schema.Literals(["mirror.example", "npm.acme.example:8443", "127.0.0.1"]),
			path: Schema.Array(Schema.Literals(["npm", "a=b", "-", "_api", "v1"])).check(
				Schema.isMaxLength(3),
			),
			slashes: Schema.Literals(["", "/", "//"]),
		},
		({ target, space, protocol, host, path, slashes }) => {
			const url = [`${protocol}://${host}`, ...path].join("/") + slashes;
			const text = target === "" ? url : `${target}${space}=${space}${url}`;
			const read = Result.getOrThrow(parseRegistryEntry(text));

			expect(parseRegistryEntry(formatRegistryEntry(read))).toEqual(Result.succeed(read));
		},
	);
});

describe("registryCandidates", () => {
	const npmrc = parseNpmrc(`registry=${RC}\n@acme:registry=${RC_ACME}`, {});

	it.each([
		[[], "lodash", [RC]],
		[[], "@acme/ui", [RC_ACME, RC]],
		[[MIRROR], "lodash", [MIRROR]],
		[[MIRROR], "@acme/ui", [RC_ACME, MIRROR]],
		[[MIRROR, OTHER], "lodash", [MIRROR, OTHER]],
		[[`@acme=${ACME}`], "@acme/ui", [ACME, RC_ACME, RC]],
		[[`@acme=${ACME}`], "@other/ui", [RC]],
		[[`@acme=${ACME}`], "lodash", [RC]],
		[[`@acme=${ACME_2}`, `@acme=${ACME}`], "@acme/ui", [ACME_2, ACME, RC_ACME, RC]],
		[[`@acme=${RC_ACME}`], "@acme/ui", [RC_ACME, RC]],
		[[`*=${MIRROR}`], "lodash", [MIRROR]],
		[[`*=${MIRROR}`], "@acme/ui", [MIRROR]],
		[[`all=${MIRROR}`, `*=${OTHER}`], "@acme/ui", [MIRROR, OTHER]],
		[[`*=${MIRROR}`, `@acme=${ACME}`], "@acme/ui", [ACME, MIRROR]],
		[[`*=${MIRROR}`, OTHER], "lodash", [MIRROR]],
	])("with %j, asks for %s at %j", (entries, name, expected) => {
		expect(registryCandidates(entries.map(entry), npmrc, name)).toEqual(expected);
	});

	it("falls back to the public registry with nothing configured", () => {
		expect(registryCandidates([], parseNpmrc("", {}), "@acme/ui")).toEqual([
			"https://registry.npmjs.org/",
		]);
	});
});

describe("unaskedEntries", () => {
	it.each([
		[[MIRROR, `@acme=${ACME}`, `@other=${OTHER}`], false, []],
		[[MIRROR, MIRROR], false, []],
		[[MIRROR, OTHER], false, [[OTHER, MIRROR]]],
		[[MIRROR, OTHER], true, []],
		[[`@acme=${ACME}`, `@acme=${ACME_2}`], false, [[`@acme=${ACME_2}`, `@acme=${ACME}`]]],
		[[`*=${MIRROR}`, `all=${OTHER}`], false, [[`*=${OTHER}`, `*=${MIRROR}`]]],
		[[OTHER, `*=${MIRROR}`], true, [[OTHER, `*=${MIRROR}`]]],
	])("with %j and fallback %s, finds %j behind another", (entries, fallback, expected) => {
		expect(
			unaskedEntries(entries.map(entry), fallback).map((unasked) => [
				formatRegistryEntry(unasked.entry),
				formatRegistryEntry(unasked.behind),
			]),
		).toEqual(expected);
	});
});

/** One request, as the fake client saw it. */
type Seen = { readonly url: string; readonly authorization: string | undefined };

/** A response, or an effect the client runs in place of answering, such as one that never settles. */
type Answer = Response | Effect.Effect<never>;

const published = (versions: ReadonlyArray<string>): Response =>
	Response.json({
		name: "@acme/ui",
		"dist-tags": { latest: versions.at(-1) },
		versions: Object.fromEntries(
			versions.map((version) => [
				version,
				{
					name: "@acme/ui",
					version,
					dist: { tarball: `https://upstream.example/@acme/ui/-/ui-${version}.tgz` },
				},
			]),
		),
	});

const PACKUMENT = "@acme%2fui";

/**
 * Runs `effect` against a backend built from `options`, whose requests are
 * answered from `answers` by URL. A URL with no answer is a 404.
 */
const running = <A>(
	effect: Effect.Effect<A, BundlerError, Registries>,
	options: NpmRegistryOptions,
	answers: Readonly<Record<string, () => Answer>>,
) => {
	const seen: Array<Seen> = [];
	const client = HttpClient.make((request, url) => {
		seen.push({ url: url.href, authorization: request.headers["authorization"] });
		const answer = answers[url.href]?.() ?? new Response(null, { status: 404 });

		return answer instanceof Response
			? Effect.succeed(HttpClientResponse.fromWeb(request, answer))
			: answer;
	});

	return Effect.result(effect).pipe(
		Effect.provide(
			layerRegistries({
				[NpmEcosystem.id]: layer({
					...options,
					skipPreflight: true,
					retry: noRetry,
				}),
			}),
		),
		Effect.provideService(HttpClient.HttpClient, client),
		Effect.map((result) => ({
			value: Result.getOrUndefined(result),
			failure: Result.isFailure(result) ? result.failure : undefined,
			urls: seen.map((request) => request.url),
			seen,
		})),
	);
};

/** `running`, for a test that needs no clock. */
const against = <A>(
	effect: Effect.Effect<A, BundlerError, Registries>,
	options: NpmRegistryOptions,
	answers: Readonly<Record<string, () => Answer>>,
) => Effect.runPromise(running(effect, options, answers));

const ecosystems = makeEcosystems(new NpmEcosystem());

const resolving = (spec: string, registryFallback: boolean) =>
	resolve([Result.getOrThrow(parseSpec(spec, ecosystems))], {
		...defaultResolveOptions,
		ecosystems,
		registryFallback,
	}).pipe(Effect.provide(layerSilentProgress));

const downloading = (resolution: Resolution) =>
	Effect.gen(function* () {
		const registry = defined((yield* Registries).of(NpmEcosystem.id));
		const pkg = defined(resolution.packages[0]);
		return yield* registry.download(pkg.manifest, pkg.manifest.dists[0], pkg.registry);
	});

describe("the npm backend's registries", () => {
	const registries = [entry(`@acme=${ACME}`), entry(`@acme=${ACME_2}`)];

	it("asks only the first candidate without a fallback", async () => {
		const { failure, urls } = await against(
			resolving("@acme/ui", false),
			{ registries },
			{ [`${ACME_2}${PACKUMENT}`]: () => published(["1.0.0"]) },
		);

		expect.soft(failure).toBeInstanceOf(PackageNotFoundError);
		expect.soft(urls).toEqual([`${ACME}${PACKUMENT}`]);
	});

	it("fetches a tarball from the registry that answered, with that registry's credentials", async () => {
		const npmrc = parseNpmrc(
			"//npm.acme.example/:_authToken=first\n//npm2.acme.example/:_authToken=second",
			{},
		);
		const tarball = `${ACME_2}@acme/ui/-/ui-1.0.0.tgz`;

		const { value, seen } = await against(
			Effect.flatMap(resolving("@acme/ui", true), downloading),
			{ registries, npmrc, rewriteTarballHost: true },
			{
				[`${ACME_2}${PACKUMENT}`]: () => published(["1.0.0"]),
				[tarball]: () => new Response(new Uint8Array([1, 2, 3])),
			},
		);

		expect.soft(value).toEqual(new Uint8Array([1, 2, 3]));
		expect.soft(seen).toEqual([
			{ url: `${ACME}${PACKUMENT}`, authorization: "Bearer first" },
			{ url: `${ACME_2}${PACKUMENT}`, authorization: "Bearer second" },
			{ url: tarball, authorization: "Bearer second" },
		]);
	});

	it.each([
		["a 401", 401, AuthenticationError],
		["a 405", 405, RegistryResponseError],
	] as const)("stops on %s under a fallback", async (_name, status, expected) => {
		const { failure, urls } = await against(
			resolving("@acme/ui", true),
			{ registries },
			{
				[`${ACME}${PACKUMENT}`]: () => new Response(null, { status }),
				[`${ACME_2}${PACKUMENT}`]: () => published(["1.0.0"]),
			},
		);

		expect.soft(failure).toBeInstanceOf(expected);
		expect.soft(urls).toEqual([`${ACME}${PACKUMENT}`]);
	});

	it.effect("stops on a timeout under a fallback", () =>
		Effect.gen(function* () {
			const asked = yield* Deferred.make<void>();
			const fiber = yield* running(
				resolving("@acme/ui", true),
				{ registries },
				{
					[`${ACME}${PACKUMENT}`]: () =>
						Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never)),
					[`${ACME_2}${PACKUMENT}`]: () => published(["1.0.0"]),
				},
			).pipe(Effect.forkChild);

			yield* Deferred.await(asked);
			yield* TestClock.adjust(DEFAULT_REQUEST_TIMEOUT);
			const { failure, urls } = yield* Fiber.join(fiber);

			expect.soft(failure).toBeInstanceOf(RegistryUnreachableError);
			expect.soft(urls).toEqual([`${ACME}${PACKUMENT}`]);
		}),
	);

	it("reports a 405 with its status, as a response it cannot use", async () => {
		const { failure } = await against(
			resolving("@acme/ui", false),
			{ registries },
			{ [`${ACME}${PACKUMENT}`]: () => new Response(null, { status: 405 }) },
		);

		expect.soft(failure).toBeInstanceOf(RegistryResponseError);
		expect.soft(failure).toHaveProperty("status", 405);
	});

	it("fails on the first registry to know a name when it holds no version in range", async () => {
		const { failure, urls } = await against(
			resolving("@acme/ui@^2", true),
			{ registries },
			{
				[`${ACME}${PACKUMENT}`]: () => published(["1.4.0"]),
				[`${ACME_2}${PACKUMENT}`]: () => published(["2.0.0"]),
			},
		);

		expect.soft(failure).toBeInstanceOf(NoMatchingVersionsError);
		expect.soft(failure).toHaveProperty("registry", ACME);
		expect.soft(urls).toEqual([`${ACME}${PACKUMENT}`]);
	});

	it("leaves a scope's .npmrc registry in force under a bare entry", async () => {
		const { value, urls } = await against(
			resolving("@acme/ui", false),
			{
				registries: [entry(MIRROR)],
				npmrc: parseNpmrc(`@acme:registry=${RC_ACME}`, {}),
			},
			{ [`${RC_ACME}${PACKUMENT}`]: () => published(["1.0.0"]) },
		);

		expect.soft(value?.packages.map((pkg) => pkg.registry)).toEqual([RC_ACME]);
		expect.soft(urls).toEqual([`${RC_ACME}${PACKUMENT}`]);
	});
});
