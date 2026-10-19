#!/usr/bin/env node
import { main } from "@packall/cli-core/node";
import { npmbCommand } from "../../command/npmb.js";
import { layerNpmrc } from "../npmrc.js";

main(npmbCommand, layerNpmrc);
