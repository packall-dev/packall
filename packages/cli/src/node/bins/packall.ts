#!/usr/bin/env node
import { main } from "@packall/host/node";
import { layerNpmrc } from "@packall/npm/node";
import { bundleCommand } from "../../commands.js";

main(bundleCommand, layerNpmrc);
