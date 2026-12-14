import type { Plugin } from "@packall/plugin";

type Gate = { readonly id: string; readonly used: boolean };

type Use = {
	readonly registration: string;
	readonly experimental: boolean;
	readonly metadata: Plugin.Any["metadata"];
	readonly used: boolean;
	readonly activeSettings: readonly string[];
	readonly capabilities: readonly string[];
};

export function gatesFor(use: Use): Gate[] {
	const { registration, used, metadata, activeSettings, capabilities } = use;
	const gates = use.experimental ? [{ id: registration, used }] : [];
	for (const feature of metadata.experimental) {
		gates.push({
			id: `${registration}:${feature.id}`,
			used:
				used &&
				(feature.settings.some((key) => activeSettings.includes(key)) ||
					feature.capabilities.some((id) => capabilities.includes(id))),
		});
	}
	return gates;
}

function matches(selector: string, ids: readonly string[], names: ReadonlyMap<string, string>) {
	if (selector === "*") return ids;
	const colon = selector.indexOf(":");
	const prefix = colon < 0 ? selector : selector.slice(0, colon);
	const name = names.get(prefix) ?? prefix;
	const suffix = selector.slice(prefix.length);
	if (suffix === ":*") {
		return ids.filter((id) => id === name || id.startsWith(name + ":"));
	}
	const id = name + suffix;
	return ids.includes(id) ? [id] : [];
}

export type PolicyDiagnostic =
	| {
			readonly code: "unknown_experimental";
			readonly severity: "warning" | "error";
			readonly index: number;
	  }
	| {
			readonly code: "experimental_not_enabled";
			readonly severity: "error";
			readonly feature: string;
	  }
	| { readonly code: "experimental_use"; readonly severity: "warning"; readonly feature: string };

export function decidePolicy(
	gates: readonly Gate[],
	names: ReadonlyMap<string, string>,
	policy: "warn" | "deny",
	selectors: readonly string[],
	strict: boolean,
) {
	const ids = gates.map((gate) => gate.id);
	const approved = new Set<string>();
	const unknown = new Set<string>();
	const diagnostics: PolicyDiagnostic[] = [];
	for (const [index, selector] of selectors.entries()) {
		const found = matches(selector, ids, names);
		if (selector !== "*" && !found.length && !unknown.has(selector)) {
			unknown.add(selector);
			diagnostics.push({
				code: "unknown_experimental",
				severity: strict ? "error" : "warning",
				index,
			});
		}
		for (const id of found) approved.add(id);
	}
	const required = gates.flatMap((gate) => (gate.used ? gate.id : []));
	for (const feature of required) {
		if (approved.has(feature)) continue;
		diagnostics.push(
			policy === "deny"
				? { code: "experimental_not_enabled", severity: "error", feature }
				: { code: "experimental_use", severity: "warning", feature },
		);
	}
	return { approved: [...approved], required, diagnostics };
}
