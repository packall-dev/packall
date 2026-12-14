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
	const python = groups.some((group) => group.registration === "pypi" && group.used);
	const uv = groups.some((group) => group.registration === "uv" && group.used);
	const gates = [
		{ id: "host:preview", used: preview, selectors: ["host:*"] },
		{ id: "pypi", used: python, selectors: ["pypi", "py", "pypi:*", "py:*"] },
		{ id: "pypi:plan", used: python && preview, selectors: ["pypi:plan", "pypi:*", "py:*"] },
	];
	if (plugins.includes("uv"))
		gates.push({ id: "uv:plan", used: uv && preview, selectors: ["uv:*"] });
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
