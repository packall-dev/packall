import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import * as Schema from "effect/Schema";

import type { Inventory } from "@packall/core";
import type { Plugin } from "@packall/plugin";
import type { nativeSettings } from "../index.js";
import { instructions } from "./install.js";

type Input = Extract<Plugin.BundleInputs<typeof nativeSettings>, { mode: "bundle" }>;
const encode = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const decode = Schema.decodeUnknownSync(
	Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const isPackage = Schema.is(
	Schema.Struct({
		name: Schema.String,
		version: Schema.String,
		dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
	}),
);

function localManifest(
	bytes: Buffer,
	name: string,
	packages: Set<string>,
	requested: ReadonlyMap<string, string>,
) {
	const manifest = decode(bytes.toString());
	if (
		!isPackage(manifest) ||
		manifest.name !== name ||
		(requested.has(name) && requested.get(name) !== manifest.version)
	)
		throw new Error("Unexpected installed package");
	for (const dependency of Object.keys(manifest.dependencies ?? {})) {
		if (!packages.has(dependency)) throw new Error("Missing dependency");
	}
	// The offline project pins every package at the root. Even devDependencies
	// can trigger registry lookups when a manager installs a local directory.
	const local: Record<string, unknown> = { ...manifest };
	for (const field of [
		"dependencies",
		"devDependencies",
		"peerDependencies",
		"peerDependenciesMeta",
		"optionalDependencies",
		"bundleDependencies",
		"bundledDependencies",
		"scripts",
		"workspaces",
	])
		delete local[field];
	return encode(local);
}

async function* files(root: string, signal: AbortSignal, prefix = ""): AsyncGenerator<string> {
	for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
		signal.throwIfAborted();
		const path = prefix + entry.name;
		if (entry.isFile()) yield path;
		else if (entry.isDirectory() && entry.name !== "node_modules")
			yield* files(root, signal, path + "/");
		else throw new Error("Expected a flat tree without links");
	}
}

async function* vendorFiles(
	modules: string,
	names: Set<string>,
	requested: ReadonlyMap<string, string>,
	signal: AbortSignal,
) {
	for (const name of names) {
		const root = join(modules, name);
		let found = false;
		// oxlint-disable-next-line no-await-in-loop -- Visit one package at a time to bound open handles.
		for await (const file of files(root, signal)) {
			const path = "vendor/" + name + "/" + file;
			// oxlint-disable-next-line no-await-in-loop -- Bound memory to one additional file while staging.
			const bytes = await readFile(join(root, file), { signal });
			if (file === "package.json") found = true;
			yield {
				path,
				bytes:
					file === "package.json" ? localManifest(bytes, name, names, requested) : bytes,
			};
		}
		if (!found) throw new Error("Missing manifest");
	}
}

export async function project(
	input: Input,
	modules: string,
	requested: ReadonlyMap<string, string>,
): Promise<Inventory> {
	const {
		signal,
		registration,
		requests,
		settings: { manager },
	} = input;
	const first = requests[0];
	if (!first) throw new Error("Missing request");
	const entries = (await readdir(modules, { withFileTypes: true })).filter(
		(entry) => !entry.name.startsWith("."),
	);
	const names = new Set<string>();
	for (const entry of entries) {
		if (!entry.isDirectory() || !/^[a-z0-9][a-z0-9._-]*$/.test(entry.name))
			throw new Error("Unsupported package");
		names.add(entry.name);
	}
	for (const name of requested.keys()) if (!names.has(name)) throw new Error("Missing root");
	const dependencies = Object.fromEntries(
		[...names].map((name) => [name, "file:./vendor/" + name]),
	);
	const payloads: Inventory["payloads"][number][] = [];
	function stage(path: string, bytes: Buffer) {
		input.stage(path, bytes);
		payloads.push({
			id: path,
			filename: basename(path),
			source: { path },
			advertisedBytes: bytes.length,
			hashes: [
				{
					algorithm: "sha512",
					digest: createHash("sha512").update(bytes).digest("base64"),
					encoding: "base64",
				},
			],
			placement: { _tag: "Fixed", groupId: "project" },
		});
		return { payloadId: path, relativePath: path };
	}
	const rootFile = stage("package.json", encode({ private: true, dependencies }));
	const vendor = [];
	for await (const { path, bytes } of vendorFiles(modules, names, requested, signal))
		vendor.push(stage(path, bytes));
	return {
		registration,
		requests: requests.map((request) => ({ ...request, targets: [] })),
		packages: [],
		groups: [
			{
				id: "project",
				prefixable: true,
				requestIds: [first.id, ...requests.slice(1).map((r) => r.id)],
				files: [rootFile, ...vendor],
			},
		],
		payloads,
		supportsManifestV2: false,
		guide: {
			contents: "Local packages prepared with " + manager,
			instructions:
				"From the directory containing package.json, run `" + instructions[manager] + "`.",
		},
	};
}
