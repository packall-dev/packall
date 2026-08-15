/**
 * The Node `.npmrc` source: npm's own search.
 *
 * `./.npmrc`, then `$NPM_CONFIG_USERCONFIG`, then `~/.npmrc` — the order npm
 * itself uses, which is why pointing this tool at a corporate registry usually
 * needs no configuration at all: the machine already has it.
 */
import * as Layer from "effect/Layer";

import { loadNpmrc } from "@packall/registry-npm/node";
import { Npmrc } from "../npmrc.js";

export const layerNpmrc: Layer.Layer<Npmrc> = Layer.succeed(Npmrc)({
	load: (explicitPath) => loadNpmrc({ explicitPath }),
});
