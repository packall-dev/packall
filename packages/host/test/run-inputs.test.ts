import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { platformTargets } from "@packall/core";
import type { HarnessOptions } from "@packall/plugin";
import { Setting } from "@packall/plugin";
import { projectRunInputs } from "../src/index.js";

const pypi = {
	python: Setting.Array(Setting.String),
	onlyBinary: Setting.Boolean.pipe(Setting.withDefault(true)),
} satisfies Setting.Fields;

const harness: HarnessOptions = {
	prod: false,
	platforms: platformTargets([{ os: "linux", cpu: "x64" }]),
	requestTimeoutMs: 10_000,
	retries: 0,
	registryFallback: false,
};

const options = {
	pypi: { python: [], onlyBinary: false },
	npm: { token: "npm-secret", python: ["3.12"] },
};

describe("projectRunInputs", () => {
	it.effect("decodes only the registration's own settings", () =>
		Effect.gen(function* () {
			const inputs = yield* projectRunInputs({
				registration: "pypi",
				settings: pypi,
				options,
				harness,
			});
			expectTypeOf(inputs.settings).toEqualTypeOf<{
				readonly onlyBinary: boolean;
				readonly python?: ReadonlyArray<string>;
			}>();
			expect.soft(inputs.settings).toEqual({ python: [], onlyBinary: false });
			expect.soft(JSON.stringify(inputs)).not.toContain("npm-secret");
		}),
	);

	it.effect("keeps harness options and settings apart", () =>
		Effect.gen(function* () {
			const inputs = yield* projectRunInputs({
				registration: "pypi",
				settings: pypi,
				options,
				harness,
			});
			expect.soft(inputs.harness).toEqual(harness);
			expect.soft(Object.keys(inputs.settings)).toEqual(["python", "onlyBinary"]);
			expect.soft(Object.keys(inputs)).toEqual(["harness", "settings"]);
		}),
	);

	it.effect("gives each plugin a frozen copy of the harness options", () =>
		Effect.gen(function* () {
			const inputs = yield* projectRunInputs({
				registration: "pypi",
				settings: pypi,
				options,
				harness,
			});
			expect.soft(inputs.harness).not.toBe(harness);
			expect.soft(Object.isFrozen(harness)).toBe(false);
			expect.soft(Object.isFrozen(inputs)).toBe(true);
			expect.soft(Object.isFrozen(inputs.harness)).toBe(true);
			expect.soft(Object.isFrozen(inputs.settings)).toBe(true);
			expect.soft(inputs.harness.platforms).toSatisfy(Object.isFrozen);
			expect.soft(() => Object.assign(inputs.harness, { prod: true })).toThrow(TypeError);
		}),
	);

	it.effect.each(["uv", "constructor"])(
		"takes the defaults of a registration %s has no options for",
		(registration) =>
			Effect.gen(function* () {
				const inputs = yield* projectRunInputs({
					registration,
					settings: pypi,
					options,
					harness,
				});
				expect(inputs.settings).toEqual({ onlyBinary: true });
			}),
	);

	it.effect("names the registration whose settings did not decode", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				projectRunInputs({ registration: "npm", settings: pypi, options, harness }),
			);
			expect.soft(error).toBeInstanceOf(Setting.SettingInputError);
			expect.soft(error).toHaveProperty("registration", "npm");
			expect.soft(error.message).toMatch(/^Invalid settings for npm\n/);
		}),
	);

	it.effect("refuses settings whose names read as one option before decoding", () =>
		Effect.gen(function* () {
			const settings = { onlyBinary: Setting.Boolean, "only-binary": Setting.Boolean };
			const error = yield* Effect.flip(
				projectRunInputs({ registration: "pypi", settings, options: {}, harness }),
			);
			expect(error).toBeInstanceOf(Setting.SettingDefinitionError);
		}),
	);
});
