import * as Effect from "effect/Effect";
import * as Stdio from "effect/Stdio";

import { runCommand } from "@packall/cli-core";
import { bundleCommand } from "./commands.js";

export const cli = Stdio.Stdio.use(({ args }) =>
	Effect.flatMap(args, (argv) => runCommand(bundleCommand, argv)),
);
