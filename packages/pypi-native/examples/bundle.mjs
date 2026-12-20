import { resolve } from "node:path";

import { NodeCrypto, NodeServices, NodeRuntime } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Layout } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { layerTransport } from "@packall/host/node";
import { layerNpmrc } from "@packall/npm/node";
import { npmPlugin } from "@packall/npm/plugin";
import { pypiNativePlugin } from "@packall/pypi-native";
import { layerManagerRunner } from "@packall/pypi-native/node";
import { pypiPlugin } from "@packall/pypi/plugin";

const [, , tool, destination] = process.argv;
if (!["pip", "uv"].includes(tool) || !destination)
	throw new Error("Usage: node examples/bundle.mjs <pip|uv> <new-directory>");
const host = Host.make({
	toolVersion: "example",
	default: "npm",
	experimentalPolicy: "deny",
	plugins: [
		["npm", npmPlugin],
		["pypi", pypiPlugin, { experimental: true }],
		["pypi-native", pypiNativePlugin, { experimental: true }],
	],
});
const requirement = "markdown-it-py==3.0.0";
const outDir = resolve(destination);
const run = host.bundle({
	specs: [`pypi-native:${requirement}`],
	experimental: ["pypi-native"],
	options: { "pypi-native": { tool } },
	layout: Layout.Dir,
	report: "files",
	outDir,
	onEvent(event) {
		if (event.kind === "warning") process.stderr.write(event.message + "\n");
	},
});
run.pipe(
	Effect.provide(
		Layer.mergeAll(
			NodeServices.layer,
			NodeCrypto.layerDigest,
			layerArchiver,
			layerManagerRunner,
			layerTransport,
			layerNpmrc,
		),
	),
	Effect.tap((report) =>
		Effect.sync(() => process.stdout.write(JSON.stringify(report.files) + "\n")),
	),
	NodeRuntime.runMain,
);
