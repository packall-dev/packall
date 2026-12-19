import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import { namingRegistry } from "../src/candidates.js";
import {
	AuthenticationError,
	LockfileOutOfDateError,
	NoMatchingVersionsError,
	PackageNotFoundError,
	RegistryUnreachableError,
	VersionNotFoundError,
} from "../src/errors.js";
import type { LockedResolveOptions } from "../src/locked-resolve.js";
import { resolveLocked } from "../src/locked-resolve.js";
import { defaultResolveOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import type { Registries } from "../src/registry.js";
import { resolve } from "../src/resolve.js";
import { fakeEcosystems, parseSpec } from "./fake-ecosystem.js";
import type { Catalog, FakeRegistryOptions } from "./fake-registry.js";
import { layerServing, makeFakeRegistry } from "./fake-registry.js";
import { lockedTree } from "./locked-tree.js";

const FIRST = "https://first.test/";
const SECOND = "https://second.test/";
const THIRD = "https://third.test/";

const opts = (overrides: Partial<LockedResolveOptions> = {}): LockedResolveOptions => ({
	...defaultResolveOptions,
	ecosystems: fakeEcosystems,
	concurrency: 4,
	...overrides,
});

/** Runs against `first` at `FIRST`, with `mirrors` behind it, and returns what was asked. */
const ask = async <A, E>(
	effect: Effect.Effect<A, E, Registries | Progress.Progress>,
	first: Catalog,
	mirrors: Record<string, Catalog>,
	options: FakeRegistryOptions = {},
) => {
	const { service, log } = makeFakeRegistry(first, { ...options, registryUrl: FIRST, mirrors });
	const result = await Effect.runPromise(
		Effect.result(effect).pipe(
			Effect.provide(Layer.mergeAll(layerServing(service), Progress.layerSilent)),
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

	it.each([
		new VersionNotFoundError("ui", "9.0.0", ["1.0.0", "2.0.0-rc.1"], undefined, ["1.0.0"]),
		new NoMatchingVersionsError("ui", "^9", ["1.0.0", "2.0.0-rc.1"], undefined, undefined, [
			"1.0.0",
		]),
	])("keeps the stable suggestions of $name when it names the registry", (error) => {
		const named = namingRegistry({
			packument: { name: "ui", distTags: {}, versions: {} },
			registry: FIRST,
			contested: true,
		})(error);

		expect.soft(named.message).toContain(` on ${FIRST}`);
		expect.soft(named.message).toContain("Most recent stable versions: 1.0.0");
	});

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
		expect.soft(failure).toHaveProperty("registry", FIRST);
		expect.soft(log.asked).not.toContain(`${SECOND} private`);
	});

	it("names the registry that answered for a pin it does not serve", async () => {
		const { failure } = await ask(
			resolveLocked(pinned, opts({ registryFallback: true })),
			first,
			{ [SECOND]: { private: { "0.9.0": {} } } },
		);

		expect.soft(failure).toHaveProperty("registry", SECOND);
		expect
			.soft(failure)
			.toHaveProperty(
				"message",
				expect.stringContaining(`pins 1 version that ${SECOND} does not serve`),
			);
	});

	it("names each missing pin's own registry when they differ", async () => {
		const { failure } = await ask(
			resolveLocked(pinned, opts({ registryFallback: true })),
			{ app: { "0.5.0": {} } },
			{ [SECOND]: { private: { "0.9.0": {} } } },
		);

		expect.soft(failure).toHaveProperty("missing", [
			{ name: "app", version: "1.0.0", registry: FIRST },
			{ name: "private", version: "1.0.0", registry: SECOND },
		]);
		expect
			.soft(failure)
			.toHaveProperty("message", expect.stringContaining(`that ${FIRST} does not serve`));
		expect
			.soft(failure)
			.toHaveProperty("message", expect.stringContaining(`0.9.0), on ${SECOND}`));
	});

	// The first registry does not know `private` when the lockfile's walk asks
	// and does when the spec's walk would. The spec reads the lockfile's answer.
	it("keeps a pinned package's registry for a spec that names it", async () => {
		const tree = lockedTree({
			roots: [{ prod: "private@1.0.0", specifier: "^1.0.0" }],
			packages: { "private@1.0.0": ["b-dep@1.0.0"], "b-dep@1.0.0": [] },
		});
		const { value, log } = await ask(
			resolveLocked(
				tree,
				opts({ registryFallback: true, specs: [parseSpec("private@1.0.0")] }),
			),
			{
				private: { "1.0.0": { dependencies: { "a-dep": "1.0.0" } } },
				"a-dep": { "1.0.0": {} },
			},
			{
				[SECOND]: {
					private: { "1.0.0": { dependencies: { "b-dep": "1.0.0" } } },
					"b-dep": { "1.0.0": {} },
				},
			},
			{ absentTimes: { private: 1 } },
		);

		expect.soft(value?.roots.map((root) => root.closure)).toEqual([
			["fake:private@1.0.0", "fake:b-dep@1.0.0"],
			["fake:private@1.0.0", "fake:b-dep@1.0.0"],
		]);
		expect.soft(registries(value?.packages ?? [])).toEqual({
			private: SECOND,
			"b-dep": SECOND,
		});
		expect
			.soft(log.asked.filter((asked) => asked.endsWith(" private")))
			.toEqual([`${FIRST} private`, `${SECOND} private`]);
	});
});
