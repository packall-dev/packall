import * as Layer from "effect/Layer";

import { Npmrc } from "../command/npmrc.js";
import { load as loadNpmrc } from "./load.js";

/** `Npmrc` on Node: the `.npmrc` files npm itself would read, in its order. */
export const layerNpmrc: Layer.Layer<Npmrc> = Layer.succeed(Npmrc)({
	load: (explicitPath) => loadNpmrc({ explicitPath }),
});
