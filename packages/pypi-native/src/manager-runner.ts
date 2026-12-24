import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

/**
 * Prepare the complete wheel set in the workspace's wheels directory.
 * Finish all writes before returning or completing interruption cleanup.
 * @since next
 */
export class ManagerRunner extends Context.Service<
	ManagerRunner,
	{
		readonly prepare: (request: {
			readonly tool: "pip" | "uv";
			readonly workspace: string;
			readonly specs: readonly string[];
			readonly warn: (message: string) => void;
		}) => Effect.Effect<void, Error, FileSystem.FileSystem | Path.Path>;
	}
>()("@packall/pypi-native/ManagerRunner") {}
