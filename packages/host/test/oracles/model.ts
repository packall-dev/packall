import type { Scenario } from "./histories.js";

function canonical(name: string) {
	if (name === "py") return "pypi";
	if (name === "js") return "npm";
	return name;
}

function route(scenario: Scenario, input: Scenario["specs"][number], id: number) {
	const raw = typeof input === "string" ? input : input.spec;
	const prefix = [...scenario.plugins, "js", "py"].find(
		(name) => raw.startsWith(name + ":") && !raw.startsWith(name + "://"),
	);
	return {
		id,
		raw,
		skipped: typeof input !== "string",
		registration: canonical(prefix ?? scenario.ecosystem),
		spec: prefix ? raw.slice(prefix.length + 1) : raw,
	};
}

function registrationError({ plugins, overrides }: Scenario) {
	if (new Set(plugins).size !== plugins.length) return "duplicate registration";
	if (overrides.some((name) => !plugins.includes(name))) return "missing override target";
	if (new Set(overrides).size !== overrides.length) return "duplicate override";
	return undefined;
}

function planningGate(registration: string, implementation: string, used: boolean) {
	const feature = implementation === "uv" ? "native" : "plan";
	const names = registration === "pypi" ? ["pypi", "py"] : ["uv"];
	const selectors = names.flatMap((name) => [name + ":*", name + ":" + feature]);
	return { id: registration + ":" + feature, used, selectors };
}

function proposal(scenario: Scenario) {
	const { plugins, overrides, preview } = scenario;
	const routes = scenario.specs.map((input, id) => route(scenario, input, id));
	const groups = plugins.map((registration) => {
		const requestIds = routes.flatMap((item) =>
			item.registration === registration && !item.skipped ? item.id : [],
		);
		return {
			registration,
			requestIds,
			used: requestIds.length > 0,
			implementation: overrides.some((name) => name === registration) ? "uv" : registration,
			experimental: registration === "pypi",
		};
	});
	const gates = [{ id: "host:preview", used: preview, selectors: ["host:*"] }];
	const python = groups.filter((group) => group.registration !== "npm");
	for (const { registration, implementation, used, experimental } of python) {
		if (experimental)
			gates.push({ id: registration, used, selectors: ["pypi", "py", "pypi:*", "py:*"] });
		gates.push(planningGate(registration, implementation, used && preview));
	}
	return { default: canonical(scenario.ecosystem), routes, groups, gates };
}

export function model(scenario: Scenario) {
	const error = registrationError(scenario);
	if (error) return [error];
	const { gates, ...routing } = proposal(scenario);
	const required = gates.flatMap((gate) => (gate.used ? gate.id : []));
	return scenario.steps.map(({ policy, approve }) => {
		const approved = gates
			.flatMap(({ id, selectors }) =>
				approve.some((value) => value === "*" || selectors.includes(value)) ? id : [],
			)
			.toSorted();
		const missing = required.filter((feature) => !approved.includes(feature));
		const unknown = approve.flatMap((value, index) =>
			value !== "*" &&
			approve.indexOf(value) === index &&
			!gates.some((gate) => gate.selectors.includes(value))
				? { code: "unknown_experimental", severity: "warning", index }
				: [],
		);
		const denied = policy === "deny";
		return {
			...routing,
			approved,
			required,
			blocked: denied && missing.length > 0,
			diagnostics: [
				...unknown,
				...missing.map((feature) =>
					denied
						? { code: "experimental_not_enabled", severity: "error", feature }
						: { code: "experimental_use", severity: "warning", feature },
				),
			],
		};
	});
}
