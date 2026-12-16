import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API } from "typescript/unstable/sync";
import { beforeAll, expect, it } from "vitest";

import { apiHistory } from "../scripts/api-history.mjs";
import { collect, renderPage } from "../scripts/api-reference.mjs";

const entries = new Map();

beforeAll(() => {
	const root = mkdtempSync(join(tmpdir(), "packall-api-reference-"));
	const api = new API({ cwd: root });
	try {
		const config = join(root, "tsconfig.json");
		const entry = join(root, "index.ts");
		writeFileSync(config, JSON.stringify({ compilerOptions: { target: "es2022", types: [] } }));
		writeFileSync(
			join(root, "types.ts"),
			`
			export type ValueOf<T> = T[keyof T];
			export type Inventory<File extends string = "tar", Data = unknown> = [File, Data];
			/** @since 0.0.1 */
			export const emit = () => {};
			export type Legacy = {
				/** @since 0.1.0 */
				timeoutMs: number;
			};
		`,
		);
		writeFileSync(
			entry,
			`
			export { ValueOf } from "./types.js";
			export { emit as emitProgress, emit as other } from "./types.js";
			export * as Model from "./types.js";

			/** @since 0.2.0 */
			export const direct = 1;
			export type Input = {
				/** @since next */
				schemaUri?: string;
				/** @internal
				 * @since next
				 */
				internalOption: boolean;
			} & ({ kind: "a" } | { kind: "b" });
			export declare namespace Registry {
				export type Service = {
					packument: () => string;
					metadata: () => string;
					/** @internal */
					size: () => number;
				};
			}
			export class Registry {}
			export class RegistryUnreachableError {
				constructor(options?: { hint?: string; timeoutMs?: number }) {}
				readonly timeoutMs = 1;
			}
			export class OutputError {
				readonly problem = "write";
				readonly existing: string[] = [];
				constructor(options?: { cause?: unknown; problem?: string; existing?: string[] }) {}
			}
			export const defaultResolveOptions = { registryFallback: false };
			export const buildManifest = (input: { registries: string[] }) => input;
			export const defaultBundleOptions: typeof defaultResolveOptions & {
				platformThreshold?: number;
			} = { ...defaultResolveOptions };
			export const trimmedDefaults: { dryRun: boolean } = {
				...defaultResolveOptions, dryRun: false,
			};
			export declare const descriptors: {
				registry: { routing: { label: string } };
				forceSpec: {
					/** @internal */
					routing: string;
				};
				/** @internal */
				optional: { ecosystem: string };
				peer: { name: string };
				spec: { routing: string };
			};
			export type BundleManifest = {
				roots: ReadonlyArray<{ environments?: string[] }>;
				options: { platformThreshold: number };
			};
			export const Layout = { Dir: "dir", Flat: "flat" } as const;
			export type Layout = typeof Layout[keyof typeof Layout];

			class Base {
				protected reset() {}
				#ticks = 0;
				/** @internal */
				debug() { return this.#ticks; }
				get count() { return this.#ticks; }
				private set count(value: number) { this.#ticks = value; }
			}
			export declare namespace ProgressRenderer {
				/** @since next */
				export type Options<T = string> = { write: (value: T) => void };
				/** @internal */
				export type State = { ticks: number };
			}
			export class ProgressRenderer<T extends string = "text"> extends Base {
				constructor(private readonly options: ProgressRenderer.Options<T>) { super(); }
				/** @since next */
				private phase = "";
				private draw() {}
				/** @since next */
				handle(value: T) { this.options.write(value); }
			}
			export class Restricted { private constructor() {} }
			export abstract class Ecosystem<Edge = unknown, Package = unknown> {
				abstract resolve(edge: Edge): Package;
			}
		`,
		);
		for (const item of collect(api, config, entry, "@packall/cli"))
			entries.set(item.name, item);
	} finally {
		api.close();
		rmSync(root, { recursive: true, force: true });
	}
});

function page(specifier, ...names) {
	return renderPage(
		{ description: "Test API" },
		specifier,
		names.map((name) => entries.get(name)),
	);
}

it("dates the public alias and namespace path independently of the target declaration", () => {
	const core = page("@packall/core", "emitProgress", "other", "Model.emit");
	expect(core.match(/\*\*Since\*\* \S+/g)).toEqual([
		"**Since** 0.1.0",
		"**Since** next",
		"**Since** next",
	]);
	expect(page("@packall/host", "emitProgress")).toContain("**Since** next");
	expect(page("@example/model", "direct")).toContain("**Since** 0.2.0");
	expect(page("@example/model", "Model.Legacy")).not.toContain("**Since** 0.1.0");
});

it("retains the first CLI exports and the later core node subpath move", () => {
	expect(apiHistory("@packall/cli", "cli").since).toBe("0.0.1");
	expect(apiHistory("@packall/cli", "bundleCommand").since).toBe("0.0.1");
	expect(apiHistory("@packall/cli", "descriptors").since).toBe("0.2.0");
	expect(apiHistory("@packall/cli", "flagDescriptors").since).toBe("0.2.0");
	expect(apiHistory("@packall/cli", "bundleCommandInput").since).toBe("next");
	expect(apiHistory("@packall/core/node", "layerArchiver").since).toBe("0.2.0");
	expect(apiHistory("@packall/core/node", "currentPlatform").since).toBe("0.5.0");
	expect(apiHistory("@packall/core", "Progress").since).toBe("0.1.0");
});

let descriptors;
beforeAll(() => {
	const api = new API({ cwd: join(import.meta.dirname, "../../..") });
	try {
		const cli = collect(
			api,
			"packages/cli/tsconfig.json",
			"packages/cli/src/index.ts",
			"@packall/cli",
		);
		descriptors = cli.find((entry) => entry.name === "descriptors");
	} finally {
		api.close();
	}
});

it("dates exactly the descriptor keys added since the published CLI", () => {
	// The same 28 keys shipped in every CLI declaration from 0.2.0 through 0.6.1.
	const original = new Set(
		`
		allVersions archiveName concurrency dryRun file force forceSpec includePrerelease
		interactive json layout layoutThreshold lockfile maxVersions npmrc optional out peer
		platform printAbsolutePath prod quiet registry retries rewriteTarballHost timeout verify yes
	`
			.trim()
			.split(/\s+/),
	);
	const keys = [...descriptors.fields.keys()].filter((key) => !key.includes("."));
	const added = keys.filter((key) => !original.has(key));
	expect(keys).toHaveLength(45);
	expect(added).toHaveLength(17);
	const text = renderPage({ description: "CLI" }, "@packall/cli", [descriptors]);
	expect(text).toContain("**Since** 0.2.0");
	expect(text).not.toContain("— `file`");
	expect(text.match(/^- \*\*Since\*\* \S+ — `\w+`$/gm)?.toSorted()).toEqual(
		added.map((key) => `- **Since** next — \`${key}\``).toSorted(),
	);
});

it("dates only the six later properties of original descriptors", () => {
	const text = renderPage({ description: "CLI" }, "@packall/cli", [descriptors]);
	expect(text.match(/^- \*\*Since\*\* \S+ — `\w+\..+`$/gm)?.toSorted()).toEqual([
		"- **Since** next — `forceSpec.routing`",
		"- **Since** next — `npmrc.ecosystem`",
		"- **Since** next — `optional.ecosystem`",
		"- **Since** next — `peer.ecosystem`",
		"- **Since** next — `registry.routing`",
		"- **Since** next — `rewriteTarballHost.ecosystem`",
	]);
});

it("omits missing and internal descriptor paths and descendants of new keys", () => {
	const text = page("@packall/cli", "descriptors");
	expect(text.match(/^- \*\*Since\*\* .+$/gm)?.toSorted()).toEqual([
		"- **Since** next — `registry.routing`",
		"- **Since** next — `spec`",
	]);
});

it("dates merged exports once and places service and field additions under their owners", () => {
	const core = page("@packall/core", "Layout", "Registry");
	expect(core.match(/^### Layout$/gm)).toHaveLength(1);
	expect(core).toMatch(
		/### Layout\n[^]*?\*\*Since\*\* 0\.1\.0\n\n- \*\*Since\*\* 0\.4\.0 — `Flat`/,
	);
	expect(core).toMatch(/### Registry\n[^]*?\*\*Since\*\* 0\.0\.1\n\n#### Registry.Service/);
	expect(core).toMatch(
		/#### Registry.Service\n[^]*?\*\*Since\*\* 0\.1\.0\n\n- \*\*Since\*\* next/,
	);
	expect(core).toContain("`metadata`");
	expect(core).not.toMatch(/— `(?:size|candidates)`/);
});

it("matches only the inline fields and constructor options that are still public", () => {
	const text = page("@packall/core", "RegistryUnreachableError", "BundleManifest");
	expect(text).toContain("- **Since** 0.3.0 — `options.hint`");
	expect(text).toContain("- **Since** 0.1.0 — `timeoutMs`");
	expect(text).toContain("- **Since** 0.1.0 — `options.timeoutMs`");
	expect(text).toContain("- **Since** next — `roots[].environments`");
	expect(text).toContain("- **Since** next — `options.platformThreshold`");
	expect(text).not.toContain("`registries`");
});

it("dates OutputError fields and constructor options independently", () => {
	const text = page("@packall/core", "OutputError");
	expect(text.match(/^- \*\*Since\*\* .+$/gm)).toEqual([
		"- **Since** next — `problem`",
		"- **Since** next — `existing`",
		"- **Since** next — `options.problem`",
		"- **Since** next — `options.existing`",
	]);
});

it("dates spread and optional fields only when the exported value exposes them", () => {
	const bundle = page("@packall/core", "defaultBundleOptions");
	const resolve = page("@packall/core", "defaultResolveOptions");
	for (const text of [bundle, resolve]) {
		expect(text).toContain("- **Since** next — `registryFallback`");
	}
	expect(bundle).toContain("- **Since** next — `platformThreshold`");
	expect(resolve).not.toContain("platformThreshold");
	const trimmed = { ...entries.get("trimmedDefaults"), name: "defaultBundleOptions" };
	const text = renderPage({ description: "Test API" }, "@packall/core", [trimmed]);
	expect(text).not.toContain("registryFallback");
	expect(text).not.toContain("platformThreshold");
});

it("keeps inline parameter history for exported arrow functions", () => {
	expect(page("@packall/core", "buildManifest")).toContain(
		"- **Since** next — `input.registries`",
	);
});

it("renders since tags on visible fields, methods and merged types", () => {
	const text = page("@packall/host/cli", "Input", "ProgressRenderer");
	expect(text).toContain("- **Since** next — `schemaUri`");
	expect(text).toContain("- **Since** next — `handle`");
	expect(text).toMatch(/#### ProgressRenderer.Options\n[^]*?\*\*Since\*\* next/);
	expect(text).not.toMatch(/— `(?:phase|internalOption)`/);
});

it("keeps the compatibility shim's first releases separate from npm and core", () => {
	const root = "@packall/registry-npm";
	expect(apiHistory(root, "Npmrc").since).toBe("next");
	expect(apiHistory(root, "LoadedNpmrc").since).toBe("0.1.0");
	expect(apiHistory(root, "LoadedNpmrc").members.get("tls")).toBe("next");
	expect(apiHistory(`${root}/node`, "LoadedNpmrc").since).toBe("0.2.0");
	expect(apiHistory(`${root}/node`, "LoadedNpmrc").members.get("tls")).toBe("0.3.0");
	expect(apiHistory(`${root}/node`, "loadNpmrc").since).toBe("0.2.0");
	expect(apiHistory("@packall/npm/node", "loadNpmrc").since).toBe("next");
	expect(apiHistory(root, "TransportFailureVisibility").since).toBe("0.5.1");
	for (const pkg of ["@packall/npm", "@packall/core"]) {
		expect(apiHistory(pkg, "TransportFailureVisibility").since).toBe("next");
	}
});

it("keeps public constructor arguments and inherited getters without exposing private state", () => {
	const { signature } = entries.get("ProgressRenderer");
	expect(signature).toContain("new (options: ");
	expect(signature).toContain("): ProgressRenderer<T>");
	expect(signature).toContain("readonly handle: (value: T) => void");
	expect(signature).toContain("readonly count: number");
	expect(signature).not.toMatch(/readonly options|phase|draw|reset|ticks|debug/);
	expect(entries.get("Restricted").signature).toBe("class Restricted");
});

it("keeps type parameters, constraints and defaults on re-exports and namespace aliases", () => {
	expect(entries.get("ValueOf").signature).toBe("type ValueOf<T> = T[keyof T]");
	expect(entries.get("Model.Inventory").signature).toBe(
		'type Model.Inventory<File extends string = "tar", Data = unknown> = [File, Data]',
	);
});

it("prints class and merged type parameters only in signatures", () => {
	const renderer = entries.get("ProgressRenderer");
	expect(renderer.signature).toContain('class ProgressRenderer<T extends string = "text">');
	expect(renderer.members).toEqual([
		expect.objectContaining({
			name: "ProgressRenderer.Options",
			signature: "type ProgressRenderer.Options<T = string> = { write: (value: T) => void; }",
		}),
	]);
	const { signature } = entries.get("Ecosystem");
	expect(signature).toContain("abstract class Ecosystem<Edge = unknown, Package = unknown>");
	expect(signature).not.toContain("new ");
});
