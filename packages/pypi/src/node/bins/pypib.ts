#!/usr/bin/env node
import * as Layer from "effect/Layer";

import { main } from "@packall/cli-core/node";
import { pypibCommand } from "../../command/pypib.js";

main(pypibCommand, Layer.empty);
