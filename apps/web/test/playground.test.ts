import { expect, it, vi, afterEach } from "vitest";

import type * as HostModule from "@packall/host";
import { Plugin, Setting } from "@packall/plugin";
import host from "../../../packages/host/package.json";
import npm from "../../../packages/npm/package.json";
import plugin from "../../../packages/plugin/package.json";
import pypi from "../../../packages/pypi/package.json";
import { catalog, current, previous, lookup, select } from "../src/features/playground/catalog";
import { inspect } from "../src/features/playground/inspect";
import type * as InspectionModule from "../src/features/playground/inspect";
import { examples, encode, restore } from "../src/features/playground/scenario";
import type { Selection, Scenario } from "../src/features/playground/scenario";

const forbidden = vi.hoisted(() =>
	vi.fn<() => never>(() => {
		throw new Error("Execution or I/O during inspection");
	}),
);
vi.mock("@packall/host", async (importOriginal) => {
	const { Host } = await importOriginal<typeof HostModule>();
	return {
		Host: {
			make: (config: Parameters<typeof Host.make>[0]) => ({
				...Host.make(config),
				bundle: forbidden,
				resolveConfig: forbidden,
			}),
		},
	};
});
vi.mock("node:child_process", () => ({ spawn: forbidden, exec: forbidden, execFile: forbidden }));
vi.mock("node:fs/promises", () => ({
	readFile: forbidden,
	writeFile: forbidden,
	mkdir: forbidden,
}));
vi.mock("../src/features/playground/inspect", async (importOriginal) => {
	const original = await importOriginal<typeof InspectionModule>();
	return { ...original, forbidden };
});
afterEach(() => {
	vi.unstubAllGlobals();
});
const [next, old] = await Promise.all([current.load(), previous.load()]);
const mixed: Scenario = examples["Mixed requests"];
const selection: Selection = {
	format: 1,
	build: current.id,
	compare: previous.id,
	scenario: mixed,
};
it("pins independent editions and only accepts complete known input", () => {
	expect(current.editions).toEqual({
		host: host.version,
		plugin: plugin.version,
		npm: npm.version,
		pypi: pypi.version,
	});
	expect(restore(encode(selection))).toEqual(selection);
	for (const input of [
		{ ...selection, format: 2 },
		{ ...selection, token: "private" },
		{ ...selection, scenario: { ...mixed, secret: "private" } },
		{
			...selection,
			scenario: {
				...mixed,
				specs: [{ spec: "https://user:secret@example.org", skipped: false }],
			},
		},
	]) {
		expect(restore(encodeURIComponent(JSON.stringify(input)))).toBeUndefined();
	}
	expect(restore("%")).toBeUndefined();
	expect(select({ ...selection, compare: "https://example.org/evil.js" })).toMatch(/unavailable/);
	expect(lookup(previous.id, 1, [previous.id])).toMatch(/retired/);
	expect(lookup(current.id, 2)).toMatch(/format/);
});
it.each(catalog)("labels example uv $uv with its descriptor's version", async ({ uv, load }) => {
	const { propose } = await load();
	expect(propose(mixed)).toMatchObject({
		groups: [{}, {}, { registration: "uv", metadata: { id: "uv", version: uv } }],
	});
});
it("uses the same sanitized input with both builds and preserves unsupported options", () => {
	const scenario: Scenario = { ...mixed, policy: "deny", approve: ["*"], frozen: true };
	const before = structuredClone(scenario);

	expect(old.propose(scenario)).toMatchObject({
		blocked: true,
		diagnostics: [{ code: "unknown_setting", registration: "uv" }],
	});
	expect(next.propose(scenario)).toMatchObject({
		blocked: false,
		required: ["pypi", "uv:native"],
	});
	expect(scenario).toEqual(before);
});
it("inspects mixed, skipped, duplicate and overridden requests synchronously without execution", () => {
	vi.stubGlobal("fetch", forbidden);
	vi.stubGlobal("showOpenFilePicker", forbidden);
	vi.stubGlobal("showSaveFilePicker", forbidden);
	for (const { propose } of [next, old]) {
		for (const example of Object.values(examples)) {
			const restored = restore(encode({ ...selection, scenario: example }));
			if (!restored) throw new Error("Failed to restore example");
			expect(propose({ ...restored.scenario, file: true, peer: true })).not.toBeInstanceOf(
				Promise,
			);
		}
		expect(propose(mixed)).toMatchObject({
			default: "npm",
			blocked: false,
			groups: [{ requestIds: [2] }, { requestIds: [0, 3] }, { requestIds: [1] }],
			diagnostics: [{ code: "experimental_use" }],
		});
		for (const approve of [[], ["py"], [], ["py:*"], ["*"]] as const) {
			expect(propose({ ...mixed, policy: "deny", approve: [...approve] })).toMatchObject({
				blocked: !approve.length,
			});
		}
		expect(propose({ ...mixed, registration: "duplicate" })).toMatch(/Duplicate/);
		expect(
			propose({
				...mixed,
				registration: "both",
				preview: true,
				policy: "deny",
				approve: ["py:*"],
			}),
		).toMatchObject({
			blocked: true,
			required: ["host:preview", "pypi", "pypi:native", "uv:native"],
		});
		expect(
			propose({
				...mixed,
				specs: [{ id: 0, spec: "py:requests", skipped: true }],
				file: true,
			}),
		).toMatchObject({
			required: [],
			groups: [{ pending: ["file", "validation"] }, { requestIds: [] }, { requestIds: [] }],
		});
	}
	expect(forbidden).not.toHaveBeenCalled();
});
it("never invokes a manager or dynamic option validation", () => {
	const manager = Plugin.make({
		id: "uv",
		version: "test",
		description: "Test manager",
		prepareBundle: forbidden,
		settings: {
			frozen: Setting.Boolean.pipe(
				Setting.withSchema<boolean, boolean>({
					"~standard": { version: 1, vendor: "test", validate: forbidden },
				}),
			),
		},
	});
	expect(inspect({ ...mixed, frozen: true }, manager)).toMatchObject({ blocked: false });
	expect(forbidden).not.toHaveBeenCalled();
});
