/**
 * `@packall/core/node` — the engine's Node-specific layers.
 *
 * Everything here is separated from the main barrel for one reason: importing
 * `@packall/core` must stay safe in a browser. The engine itself reaches the
 * outside world only through services — `Registry`, `Progress`, `Archiver`,
 * `FileSystem`, `Path`, `Crypto` — so the platform lives at the edges, and this
 * is the Node edge. A browser supplies its own.
 *
 * This is the entry point's whole public API.
 */

export { layerArchiver } from "./archiver.js";
export { currentPlatform } from "./platform.js";
