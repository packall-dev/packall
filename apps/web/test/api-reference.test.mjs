import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API } from "typescript/unstable/sync";
import { beforeAll, expect, it } from "vitest";

import { collect } from "../scripts/api-reference.mjs";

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
		`,
		);
		writeFileSync(
			entry,
			`
			export { ValueOf } from "./types.js";
			export * as Model from "./types.js";

			class Base {
				protected reset() {}
				#ticks = 0;
				/** @internal */
				debug() { return this.#ticks; }
				get count() { return this.#ticks; }
				private set count(value: number) { this.#ticks = value; }
			}
			export declare namespace ProgressRenderer {
				export type Options<T = string> = { write: (value: T) => void };
				/** @internal */
				export type State = { ticks: number };
			}
			export class ProgressRenderer<T extends string = "text"> extends Base {
				constructor(private readonly options: ProgressRenderer.Options<T>) { super(); }
				private phase = "";
				private draw() {}
				handle(value: T) { this.options.write(value); }
			}
			export class Restricted { private constructor() {} }
			export abstract class Ecosystem<Edge = unknown, Package = unknown> {
				abstract resolve(edge: Edge): Package;
			}
		`,
		);
		for (const item of collect(api, config, entry)) entries.set(item.name, item);
	} finally {
		api.close();
		rmSync(root, { recursive: true, force: true });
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
