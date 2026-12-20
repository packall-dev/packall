import * as Schema from "effect/Schema";

import { Setting } from "@packall/plugin";

/** @since next */
export const nativeSettings = {
	manager: Setting.String.pipe(
		Setting.withSchema(Schema.Literals(["npm", "pnpm", "bun"])),
		Setting.withDefault("npm"),
		Setting.withDescription("Installed package manager to run on PATH."),
	),
};
