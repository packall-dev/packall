#!/usr/bin/env node
import * as Layer from "effect/Layer";

import { main } from "@packall/host/node";
import { pypibCommand } from "../../command/pypib.js";

main(pypibCommand, Layer.empty);
