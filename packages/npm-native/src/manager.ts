import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { npmSettings } from "@packall/npm/plugin";
import { Setting } from "@packall/plugin";
import type { Plugin } from "@packall/plugin";

export const managers = ["npm", "pnpm", "bun", "upm"] as const;
export type Manager = (typeof managers)[number];

export const lockNames = {
	npm: "package-lock.json",
	pnpm: "pnpm-lock.yaml",
	bun: "bun.lock",
	upm: "upm.lock",
} as const;

/** @since next */
export const nativeSettings = {
	...npmSettings,
	manager: Setting.String.pipe(
		Setting.withSchema(Schema.Literals(managers)),
		Setting.withDescription("Installed manager. Defaults to project detection, then PATH."),
	),
	arg: Setting.Array(Setting.String).pipe(
		Setting.withDefault([]),
		Setting.secret,
		Setting.withDescription(
			"Additional lock flags, one per entry. Supply values as --key=value.",
		),
	),
};
export type Input = Plugin.BundleInputs<typeof nativeSettings>;

/** Resolve the scratch project's dependencies without running lifecycle scripts.
 * @since next
 */
export class ManagerRunner extends Context.Service<
	ManagerRunner,
	{
		readonly available: (manager: Manager) => Effect.Effect<boolean, Error>;
		readonly lock: (options: {
			manager: Manager;
			cwd: string;
			args: readonly string[];
			signal: AbortSignal;
		}) => Effect.Effect<void, Error>;
	}
>()("@packall/npm-native/ManagerRunner") {}
