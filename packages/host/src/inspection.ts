import type { HarnessOptions } from "@packall/plugin";
import type { PolicyDiagnostic } from "./experimental.js";
import { decidePolicy, gatesFor } from "./experimental.js";
import type {
	Registration,
	InputDiagnostic,
	InspectionRequest,
	Route,
	Group,
	RoutedGroup,
} from "./routing.js";
import { routeRequest } from "./routing.js";

type Pending = "file" | "validation" | "resolution";

function checkNames(
	registration: string,
	source: "capabilities" | "options",
	given: readonly string[],
	known: readonly string[],
	errors: InputDiagnostic[],
) {
	for (const [index, name] of given.entries()) {
		if (!known.includes(name)) {
			errors.push({
				severity: "error",
				code: source === "options" ? "unknown_setting" : "unknown_capability",
				source,
				registration,
				index,
			});
		}
	}
}

function active(value: unknown) {
	return value !== undefined && value !== false && !(Array.isArray(value) && !value.length);
}

function proposedSettings(
	settings: RoutedGroup["settings"],
	options: Readonly<Record<string, unknown>>,
	decoded?: Readonly<Record<string, unknown>>,
) {
	const supplied: string[] = [];
	const activeSettings: string[] = [];
	for (const [name, setting] of Object.entries(settings)) {
		const explicit = Object.hasOwn(options, name) ? options[name] : undefined;
		if (explicit !== undefined) supplied.push(name);
		// Discovery metadata omits secret defaults, which can still activate a gate.
		const value = decoded
			? decoded[name]
			: explicit === undefined
				? setting.fallback
				: explicit;
		if (active(value)) {
			activeSettings.push(name);
		}
	}
	return { supplied, activeSettings };
}

function planningCapabilities(group: RoutedGroup, given: readonly string[] = [], dryRun = false) {
	if (
		dryRun &&
		group.metadata.kind === "manager" &&
		group.requestIds.length &&
		group.metadata.capabilities.includes("plan")
	)
		return [...given, "plan"];
	return given;
}

function describeGroup(
	{ settings, ...group }: RoutedGroup,
	options: Readonly<Record<string, unknown>> = {},
	capabilities: readonly string[] = [],
	errors: InputDiagnostic[],
	decoded?: Readonly<Record<string, unknown>>,
) {
	const { metadata, registration, requestIds, lockfile, file } = group;
	const used = lockfile || requestIds.length > 0;
	checkNames(
		registration,
		"options",
		Object.keys(options),
		metadata.options.map((option) => option.name),
		errors,
	);
	checkNames(registration, "capabilities", capabilities, metadata.capabilities, errors);
	const { supplied, activeSettings } = proposedSettings(settings, options, decoded);
	const pending: Pending[] = [];
	if (file) pending.push("file");
	if ((used || file) && metadata.options.length) pending.push("validation");
	if (used) pending.push("resolution");
	const gates = gatesFor({ ...group, used, activeSettings, capabilities });
	return { group: { ...group, used, supplied, pending }, gates };
}

/**
 * A proposal, including any errors that would block a run. Routes retain
 * unredacted input. Diagnostics refer to zero-based positions or known IDs.
 * Groups follow registration order and list only non-skipped request IDs.
 * @since next
 */
export type Inspection = {
	readonly default: string | undefined;
	readonly routes: readonly Route[];
	readonly groups: ReadonlyArray<
		Readonly<Group> & {
			readonly used: boolean;
			readonly supplied: readonly string[];
			readonly pending: readonly Pending[];
		}
	>;
	readonly harness: readonly (keyof HarnessOptions)[];
	readonly approved: readonly string[];
	readonly required: readonly string[];
	readonly diagnostics: readonly (InputDiagnostic | PolicyDiagnostic)[];
	readonly blocked: boolean;
};

export function registrationNames(
	registrations: readonly Registration[],
): ReadonlyMap<string, string> {
	const names = new Map<string, string>();
	for (const { name, aliases } of registrations) {
		names.set(name, name);
		for (const alias of aliases) names.set(alias, name);
	}
	return names;
}

export function inspection(
	registrations: readonly Registration[],
	fallback: string,
	features: readonly string[],
	policy: "warn" | "deny",
) {
	const names = registrationNames(registrations);
	if (features.length && names.has("host"))
		throw new TypeError("Host features reserve the host namespace");

	return (
		request: InspectionRequest,
		decoded?: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
	) => {
		const { selected, routes, groups, options, capabilities, errors } = routeRequest(
			request,
			registrations,
			names,
			fallback,
		);
		const { hostFeatures = [] } = request;
		const planning =
			request.dryRun || ("replan" in request && typeof request.replan === "function");
		const proposed = Array.from(groups.values(), (group) =>
			describeGroup(
				group,
				options.get(group.registration),
				planningCapabilities(group, capabilities.get(group.registration), planning),
				errors,
				decoded?.get(group.registration),
			),
		);
		for (const [index, feature] of hostFeatures.entries()) {
			if (!features.includes(feature))
				errors.push({
					severity: "error",
					code: "unknown_host_feature",
					source: "hostFeatures",
					index,
				});
		}
		const gates = [
			...features.map((id) => ({ id: "host:" + id, used: hostFeatures.includes(id) })),
			...proposed.flatMap((entry) => entry.gates),
		];
		const decision = decidePolicy(
			gates,
			names,
			request.experimentalPolicy ?? policy,
			request.experimental ?? [],
			request.experimentalStrict ?? false,
		);
		const diagnostics = [...errors, ...decision.diagnostics];
		const harness = new Set(registrations.flatMap((entry) => entry.plugin.metadata.harness));
		const report: Inspection = {
			default: selected,
			routes,
			groups: proposed.map((entry) => entry.group),
			harness: [...harness].filter(
				(key) =>
					Object.hasOwn(request.harness ?? {}, key) &&
					request.harness?.[key] !== undefined,
			),
			approved: decision.approved,
			required: decision.required,
			diagnostics,
			blocked: diagnostics.some((diagnostic) => diagnostic.severity === "error"),
		};
		return { report, options };
	};
}
