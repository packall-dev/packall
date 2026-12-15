export * from "@packall/host/cli";
import manifest from "../package.json" with { type: "json" };
export const cliConfig = { name: "packall", version: manifest.version } as const;
export const VERSION = cliConfig.version;
