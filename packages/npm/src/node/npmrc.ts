import * as Layer from "effect/Layer";

import { Npmrc } from "../npmrc/service.js";
import { load as loadNpmrc } from "./load.js";

export const layerNpmrc: Layer.Layer<Npmrc> = Layer.succeed(Npmrc)({
	load: (explicitPath) => loadNpmrc({ explicitPath }),
});
