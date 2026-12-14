import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { vi } from "vitest";

import { Host } from "@packall/host";
import { Plugin } from "@packall/plugin";
import type { Scenario } from "./histories.js";
import { histories } from "./histories.js";
import { model } from "./model.js";

function registrationFailure(error: unknown) {
	if (!(error instanceof TypeError)) throw error;
	const failures = {
		"Duplicate registration": "duplicate registration",
		"Duplicate override": "duplicate override",
		"Cannot override unknown": "missing override target",
	};
	const match = Object.entries(failures).find(([prefix]) => error.message.startsWith(prefix));
	if (!match) throw error;
	return match[1];
}

function register(scenario: Scenario, policy: "warn" | "deny", forbidden: () => never) {
	const npm = Plugin.make({
		id: "npm",
		version: "1",
		description: "Node registry",
		rules: forbidden,
		registry: forbidden,
	});
	const pypi = Plugin.make({
		id: "pypi",
		version: "1",
		description: "Python registry",
		capabilities: ["plan"],
		experimental: [{ id: "plan", capabilities: ["plan"] }],
		rules: forbidden,
		registry: forbidden,
	});
	const uv = Plugin.make({
		id: "uv",
		version: "1",
		description: "Python manager",
		capabilities: ["plan"],
		experimental: [{ id: "native", capabilities: ["plan"] }],
		prepareBundle: forbidden,
	});
	const entries = {
		npm: ["npm", npm, { aliases: ["js"] }],
		pypi: ["pypi", pypi, { aliases: ["py"], experimental: true }],
		uv: ["uv", uv],
	} as const;
	try {
		return Host.make({
			toolVersion: "1",
			default: "npm",
			plugins: scenario.plugins.map((name) => entries[name]),
			overrides: scenario.overrides.map((name) => [name, uv] as const),
			experimentalFeatures: ["preview"],
			experimentalPolicy: policy === "deny" ? policy : undefined,
		});
	} catch (error) {
		return registrationFailure(error);
	}
}

function requestFor({ plugins, specs, ecosystem, preview }: Scenario): Host.InspectionRequest {
	if (!preview) return { specs, ecosystem };
	return {
		specs,
		ecosystem,
		hostFeatures: ["preview"],
		capabilities: {
			pypi: ["plan"],
			...(plugins.includes("uv") && { uv: ["plan"] }),
		},
	};
}

function inspect(scenario: Scenario, observe: (checkpoint: string, value: unknown) => void) {
	const forbidden = vi.fn<() => never>(() => {
		throw new Error("Inspection called a plugin hook or fetch");
	});
	vi.stubGlobal("fetch", forbidden);
	try {
		const hosts = new Map<string, ReturnType<typeof register>>();
		const request = requestFor(scenario);
		for (const { policy, approve } of scenario.steps) {
			const host = hosts.get(policy) ?? register(scenario, policy, forbidden);
			if (typeof host === "string") {
				observe("registration", host);
				return;
			}
			hosts.set(policy, host);
			const result = host.inspect({ ...request, experimental: approve });
			observe("inspection", {
				default: result.default,
				routes: result.routes,
				groups: result.groups.map(
					({ registration, metadata, experimental, requestIds, used }) => ({
						registration,
						implementation: metadata.id,
						experimental,
						requestIds,
						used,
					}),
				),
				approved: result.approved.toSorted(),
				required: result.required,
				blocked: result.blocked,
				diagnostics: result.diagnostics,
			});
		}
	} finally {
		vi.unstubAllGlobals();
		observe("calls", forbidden.mock.calls.length);
	}
}

oracleProperty({
	id: "host-inspection",
	law: {
		statement:
			"Inspect each spec under the active registration and current approvals. Deny blocks the whole proposal. Inspection makes no execution calls.",
		authority: "Host.make and Host.inspect",
		limits: "Static npm, PyPI and uv descriptors with in-memory specs. No file discovery or resolution.",
	},
	histories,
	timeout: 10_000,
	model,
	driver: inspect,
	check: (_, trace, expected) => {
		const reports = trace.slice(0, -1);
		const differences = reports.map((actual, index) =>
			differs(
				actual.checkpoint,
				"current approvals and routes",
				actual.value,
				expected[index],
				`unexpected result at step ${index + 1}`,
			),
		);
		return (
			differs(
				"calls",
				"one report per step without execution",
				{ calls: trace.at(-1)?.value, reports: reports.length },
				{ calls: 0, reports: expected.length },
			) ??
			differences.find((difference) => difference !== undefined) ??
			pass
		);
	},
	calibrations: [
		{
			name: "a revoked approval persists",
			history: { fixed: "mixed" },
			law: "current approvals and routes",
			difference: "step 4",
			driver: (scenario, observe) => {
				const steps = scenario.steps.map((step, index) => ({
					...step,
					approve: scenario.steps.slice(0, index + 1).flatMap((prior) => prior.approve),
				}));
				inspect({ ...scenario, steps }, observe);
			},
		},
	],
});
