import * as Layer from "effect/Layer";

import { ManagerRunner } from "../manager.js";
import { available, lock } from "./install.js";

/** @since next */
export const layerManagerRunner = Layer.succeed(ManagerRunner, { available, lock });
