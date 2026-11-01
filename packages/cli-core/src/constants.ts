import { cliConfig } from "./configs/cli.config.js";

/** `cliConfig.version`: the version `--version` prints and every bundle manifest records. */
export const VERSION = cliConfig.version;

/** How every command names packall to the registries it asks, as its `user-agent` header. */
export const USER_AGENT = "packall (+https://www.npmjs.com/package/@packall/cli)";
