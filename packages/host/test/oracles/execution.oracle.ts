import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as Effect from "effect/Effect";
import * as fc from "fast-check";
import { vi } from "vitest";

import type { Inventory } from "@packall/core";
import { Host } from "@packall/host";
import { Plugin } from "@packall/plugin";
import type { Input } from "../execution-fixtures.js";
import { details, dry, engine, inventory, toolVersion } from "../execution-fixtures.js";

const managerSpec = fc.oneof(
	fc.constantFrom("uv:two", "store:two"),
	fc.record({ spec: fc.constant("uv:two"), skipped: fc.constant(true) }),
);
const stableSpec = fc.constantFrom("one", "npm:one");
const arbitrary = fc.record({
	specs: fc.oneof(fc.tuple(stableSpec, managerSpec), fc.tuple(managerSpec, stableSpec)),
	steps: fc.array(
		fc.array(fc.constantFrom("*", "uv:*", "store:*", "store:preview", "host:*"), {
			maxLength: 2,
		}),
		{ minLength: 1, maxLength: 4 },
	),
});

function approvals(selectors: readonly string[]) {
	const approved: string[] = [];
	if (selectors.includes("*") || selectors.includes("host:*")) approved.push("host:preview");
	if (selectors.some((value) => ["*", "uv:*", "store:*", "store:preview"].includes(value)))
		approved.push("store:preview");
	return approved;
}

oracleProperty({
	id: "host-execution",
	law: {
		statement:
			"Deny refuses a mixed dry run before either backend starts unless every selected gate is approved for that run.",
		authority: "Host.bundle experimental policy",
		limits: "One in-memory engine and one manager with an experimental plan capability.",
	},
	timeout: 10_000,
	histories: {
		arbitrary,
		runs: 16,
		fixedSeeds: [223],
		fixed: [
			{
				name: "deny, approve, revoke",
				history: { specs: ["one", "uv:two"], steps: [[], ["uv:*"], []] },
			},
		],
	},
	model: ({ specs, steps }) => {
		const requests = specs.flatMap((raw, id) =>
			typeof raw === "string" && /^(uv|store):/.test(raw) ? { id, spec: "two" } : [],
		);
		const required = requests.length ? ["store:preview"] : [];
		const managers = requests.length ? [requests] : [];
		return steps.map((selectors) => {
			const approved = approvals(selectors);
			const blocked = required.some((gate) => !approved.includes(gate));
			return {
				inspection: { required, blocked, calls: 0 },
				result: blocked
					? {
							code: "policy",
							diagnostics: [
								{
									code: "experimental_not_enabled",
									severity: "error",
									feature: "store:preview",
								},
							],
						}
					: { approved },
				registry: blocked ? 0 : 1,
				managers: blocked ? [] : managers,
				downloads: 0,
			};
		});
	},
	driver: ({ specs, steps }, observe) => {
		const stable = engine();
		const prepareBundle = vi.fn<(input: Input) => Promise<Inventory>>(async (input) =>
			inventory(input),
		);
		const store = Plugin.make({
			...details,
			prepareBundle,
			capabilities: ["plan"],
			experimental: [{ id: "preview", capabilities: ["plan"] }],
		});
		const host = Host.make({
			toolVersion,
			default: "npm",
			experimentalPolicy: "deny",
			experimentalFeatures: ["preview"],
			plugins: [
				["npm", stable.plugin],
				["store", store, { aliases: ["uv"] }],
			],
		});
		const hooks = [stable.rules, stable.registry, stable.download, prepareBundle];
		return Effect.runPromise(
			Effect.gen(function* () {
				for (const experimental of steps) {
					for (const hook of hooks) hook.mockClear();
					const request = { ...dry, specs, experimental };
					const { required, blocked } = host.inspect(request);
					const calls = hooks.reduce((total, hook) => total + hook.mock.calls.length, 0);
					const result = yield* host.bundle(request).pipe(
						Effect.match({
							onFailure: ({ code, diagnostics }) => ({ code, diagnostics }),
							onSuccess: ({ approved }) => ({ approved: approved.toSorted() }),
						}),
					);
					observe("dry run", {
						inspection: { required, blocked, calls },
						result,
						registry: stable.registry.mock.calls.length,
						managers: prepareBundle.mock.calls.map(([input]) => input.requests),
						downloads: stable.download.mock.calls.length,
					});
				}
			}),
		);
	},
	check: (_, trace, expected) =>
		differs(
			"dry run",
			"whole-run denial",
			trace.map((item) => item.value),
			expected,
		) ?? pass,
});
