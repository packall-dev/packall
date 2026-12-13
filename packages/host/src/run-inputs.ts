import * as Effect from "effect/Effect";

import type { PlatformFilter, PlatformTarget } from "@packall/core";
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

const projectTarget = ({ os, cpu, libc }: PlatformTarget): PlatformTarget =>
	Object.freeze({
		os,
		...(cpu === undefined ? {} : { cpu }),
		...(libc === undefined ? {} : { libc }),
	});

const projectPlatforms = (platforms: PlatformFilter): PlatformFilter =>
	platforms._tag === "All"
		? Object.freeze({ _tag: "All" })
		: Object.freeze({
				_tag: "Targets",
				targets: Object.freeze(platforms.targets.map(projectTarget)),
				...(platforms.raw === undefined ? {} : { raw: Object.freeze([...platforms.raw]) }),
			});

// Only the declared options are copied: a host may pass its whole configuration,
// whose other fields are not a plugin's to read and may not be cloneable.
const projectHarness = (harness: HarnessOptions): HarnessOptions =>
	Object.freeze({
		prod: harness.prod,
		platforms: projectPlatforms(harness.platforms),
		requestTimeoutMs: harness.requestTimeoutMs,
		retries: harness.retries,
		registryFallback: harness.registryFallback,
	});

/**
 * The inputs one registration's plugin receives for a run.
 *
 * `settings` decodes from `options[registration]` alone, so a plugin never
 * sees another registration's settings. `harness` is a frozen copy of the
 * options `HarnessOptions` declares and no other field of `request.harness`,
 * so a plugin cannot change it for the host or for another plugin.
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
		return Object.freeze({ harness: projectHarness(request.harness), settings });
	});
