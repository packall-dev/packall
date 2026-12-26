import { NodeCrypto, NodeRuntime, NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Layout } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { layerTransport } from "@packall/host/node";
import { npmNativePlugin } from "@packall/npm-native";
import { layerManagerRunner } from "@packall/npm-native/node";
import { layerNpmrc } from "@packall/npm/node";
import { npmPlugin } from "@packall/npm/plugin";
import { pypiPlugin } from "@packall/pypi/plugin";

const host = Host.make({
	toolVersion: "example",
	default: "npm",
	experimentalPolicy: "deny",
	plugins: [
		["npm", npmPlugin],
		["pypi", pypiPlugin, { experimental: true }],
		["npm-native", npmNativePlugin, { aliases: ["npm-n"], experimental: true }],
	],
});

const [manager, outDir] = process.argv.slice(2);
if (!manager || !outDir)
	throw new Error("Usage: node examples/bundle.mjs <npm|pnpm|bun|upm> <directory>");
host.bundle({
	specs: ["npm-n:is-odd@3.0.1"],
	options: { "npm-native": { manager } },
	experimental: ["npm-native"],
	report: "files",
	layout: Layout.Dir,
	outDir,
	onEvent(event) {
		if (event.kind === "warning" || event.kind === "progress")
			process.stderr.write(event.message + "\n");
	},
}).pipe(
	Effect.provide(
		Layer.mergeAll(
			NodeServices.layer,
			layerManagerRunner,
			NodeCrypto.layerDigest,
			layerArchiver,
			layerNpmrc,
			layerTransport,
		),
	),
	NodeRuntime.runMain,
);
