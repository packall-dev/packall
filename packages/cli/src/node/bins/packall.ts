#!/usr/bin/env node
import { main } from "@packall/cli-core/node";
import { layerNpmrc } from "@packall/npm/node";
import { bundleCommand } from "../../commands.js";

main(bundleCommand, layerNpmrc);
