import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import {
	AuthenticationError,
	LockfileOutOfDateError,
	NoMatchingVersionsError,
	PackageNotFoundError,
	RegistryUnreachableError,
	VersionNotFoundError,
} from "../src/errors.js";
import { resolveLocked } from "../src/locked-resolve.js";
import { defaultResolveOptions, type ResolveOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import { Registry } from "../src/registry.js";
import { resolve } from "../src/resolve.js";
import { fakeEcosystems, parseSpec } from "./fake-ecosystem.js";
import { makeFakeRegistry, type Catalog, type FakeRegistryOptions } from "./fake-registry.js";
import { lockedTree } from "./locked-tree.js";

const FIRST = "https://first.test/";
const SECOND = "https://second.test/";
const THIRD = "https://third.test/";

const opts = (overrides: Partial<ResolveOptions> = {}): ResolveOptions => ({
	...defaultResolveOptions,
	ecosystems: fakeEcosystems,
	concurrency: 4,
	...overrides,
});

/** Runs against `first` at `FIRST`, with `mirrors` behind it, and returns what was asked. */
const ask = async <A, E>(
	effect: Effect.Effect<A, E, Registry | Progress.Progress>,
	first: Catalog,
	mirrors: Record<string, Catalog>,
	options: FakeRegistryOptions = {},
) => {
	const { service, log } = makeFakeRegistry(first, { ...options, registryUrl: FIRST, mirrors });
	const result = await Effect.runPromise(
		Effect.result(effect).pipe(
			Effect.provide(Layer.mergeAll(Layer.succeed(Registry)(service), Progress.layerSilent)),
		),
	);
	return {
		value: Result.getOrUndefined(result),
		failure: Result.isFailure(result) ? result.failure : undefined,
		log,
	};
};

const registries = (
	packages: ReadonlyArray<{ readonly name: string; readonly registry: string }>,
): Record<string, string> => Object.fromEntries(packages.map((pkg) => [pkg.name, pkg.registry]));

describe("a package's registries", () => {
	const first: Catalog = { app: { "1.0.0": { dependencies: { private: "^1.0.0" } } } };
	const second: Catalog = { private: { "1.0.0": {}, "1.1.0": {} } };

	it("asks only the first without a fallback", async () => {
		const { failure, log } = await ask(resolve([parseSpec("app@1.0.0")], opts()), first, {
			[SECOND]: second,
		});

		expect.soft(failure).toBeInstanceOf(PackageNotFoundError);
		expect.soft(failure).toMatchObject({ asked: [FIRST] });
		expect.soft(log.asked).toEqual([`${FIRST} app`, `${FIRST} private`]);
	});

	it("moves to the next when one does not know the package, and records which answered", async () => {
		const { value, log } = await ask(
			resolve([parseSpec("app@1.0.0")], opts({ registryFallback: true })),
			first,
			{ [SECOND]: second, [THIRD]: second },
		);

		expect.soft(registries(value?.packages ?? [])).toEqual({ app: FIRST, private: SECOND });
		expect.soft(log.asked).toEqual([`${FIRST} app`, `${FIRST} private`, `${SECOND} private`]);
	});

	it("names every registry asked when none knows the package", async () => {
		const { failure } = await ask(
			resolve([parseSpec("nope")], opts({ registryFallback: true })),
			first,
			{ [SECOND]: second },
		);

		expect.soft(failure).toBeInstanceOf(PackageNotFoundError);
		expect.soft(failure).toMatchObject({ asked: [FIRST, SECOND] });
		expect
			.soft(failure)
			.toHaveProperty(
				"message",
				`Package "nope" was not found on any of ${FIRST}, ${SECOND}`,
			);
	});

	it.each([
		["a rejected request", { unauthorized: ["private"] }, AuthenticationError],
		["an unreachable registry", { unreachable: ["private"] }, RegistryUnreachableError],
	] as const)("stops on %s, fallback or not", async (_name, options, expected) => {
		const { failure, log } = await ask(
			resolve([parseSpec("private")], opts({ registryFallback: true })),
			first,
			{ [SECOND]: second },
			options,
		);

		expect.soft(failure).toBeInstanceOf(expected);
		expect.soft(log.asked).toEqual([`${FIRST} private`]);
	});

	it.each([
		["a range", "ui@^2", NoMatchingVersionsError, `No published version of ui on ${FIRST}`],
		["a version", "ui@2.0.0", VersionNotFoundError, `ui@2.0.0 does not exist on ${FIRST}`],
	] as const)(
		"never takes %s from a later registry once one knows the name",
		async (_name, spec, expected, message) => {
			const { failure, log } = await ask(
				resolve([parseSpec(spec)], opts({ registryFallback: true })),
				{ ui: { "1.4.0": {} } },
				{ [SECOND]: { ui: { "2.0.0": {} } } },
			);

			expect.soft(failure).toBeInstanceOf(expected);
			expect.soft(failure).toHaveProperty("registry", FIRST);
			expect.soft(failure).toHaveProperty("message", expect.stringContaining(message));
			expect.soft(log.asked).toEqual([`${FIRST} ui`]);
		},
	);

	it("leaves the registry out of a version error when there was one to ask", async () => {
		const { failure } = await ask(
			resolve([parseSpec("ui@^2")], opts()),
			{ ui: { "1.4.0": {} } },
			{},
		);

		expect.soft(failure).toHaveProperty("registry", undefined);
		expect
			.soft(failure)
			.toHaveProperty(
				"message",
				expect.stringContaining("No published version of ui satisfies"),
			);
	});
});

describe("a lockfile's registries", () => {
	const pinned = lockedTree({
		roots: [{ prod: "app@1.0.0", specifier: "^1.0.0" }],
		packages: { "app@1.0.0": ["private@1.0.0"], "private@1.0.0": [] },
	});
	const first: Catalog = { app: { "1.0.0": {} } };

	it("records the registry that answered for each pinned package", async () => {
		const { value } = await ask(
			resolveLocked(pinned, opts({ registryFallback: true })),
			first,
			{ [SECOND]: { private: { "1.0.0": {} } } },
		);

		expect(registries(value?.packages ?? [])).toEqual({ app: FIRST, private: SECOND });
	});

	it("reports a pin the first registry to know the name does not serve", async () => {
		const { failure, log } = await ask(
			resolveLocked(pinned, opts({ registryFallback: true })),
			{ ...first, private: { "0.9.0": {} } },
			{ [SECOND]: { private: { "1.0.0": {} } } },
		);

		expect.soft(failure).toBeInstanceOf(LockfileOutOfDateError);
		expect.soft(log.asked).not.toContain(`${SECOND} private`);
	});
});
