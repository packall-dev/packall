import * as Effect from "effect/Effect";

import type { HarnessOptions, RunInputs } from "@packall/plugin";
import { Setting } from "@packall/plugin";

/** What {@link projectRunInputs} builds one registration's inputs from. */
export type RunInputsRequest<S extends Setting.Fields> = {
	/** The registration whose plugin receives the inputs. */
	readonly registration: string;
	/** The settings that registration's plugin declares. */
	readonly settings: S;
	/** Every registration's serialized settings, keyed by registration. */
	readonly options: Readonly<Record<string, unknown>>;
	readonly harness: HarnessOptions;
};

function freezeDeep<T>(value: T): T {
	if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
	for (const entry of Object.values(value)) freezeDeep(entry);
	return Object.freeze(value);
}

/**
 * The inputs one registration's plugin receives for a run.
 *
 * `settings` decodes from `options[registration]` alone, so a plugin never
 * sees another registration's settings. `harness` is a frozen copy, which a
 * plugin cannot change for the host or for another plugin.
 */
export const projectRunInputs = <S extends Setting.Fields>(
	request: RunInputsRequest<S>,
): Effect.Effect<RunInputs<S>, Setting.SettingDefinitionError | Setting.SettingInputError> =>
	Effect.gen(function* () {
		const { registration, options } = request;
		const own = Object.hasOwn(options, registration) ? options[registration] : undefined;
		const settings = yield* Setting.decode(request.settings, own).pipe(
			Effect.catchTag("SettingInputError", (error) =>
				Effect.fail(new Setting.SettingInputError(error.issues, registration)),
			),
		);
		return Object.freeze({ harness: freezeDeep(structuredClone(request.harness)), settings });
	});
