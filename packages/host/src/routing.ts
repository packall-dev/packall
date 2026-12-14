import * as Schema from "effect/Schema";

import { prefixedEcosystemId } from "@packall/core";
import type { HarnessOptions, Plugin } from "@packall/plugin";

const Strings = Schema.Array(Schema.String);
const PlatformTargetSchema = Schema.Struct({
	os: Schema.String,
	cpu: Schema.optional(Schema.String),
	libc: Schema.optional(Schema.String),
});
const HarnessSchema: Schema.Schema<Partial<HarnessOptions>> = Schema.Struct({
	prod: Schema.optional(Schema.Boolean),
	platforms: Schema.optional(
		Schema.Union([
			Schema.Struct({ _tag: Schema.Literal("All") }),
			Schema.Struct({
				_tag: Schema.Literal("Targets"),
				targets: Schema.Array(PlatformTargetSchema),
				raw: Schema.optional(Strings),
			}),
		]),
	),
	requestTimeoutMs: Schema.optional(Schema.Finite),
	retries: Schema.optional(Schema.Int),
	registryFallback: Schema.optional(Schema.Boolean),
});
const RequestSchema = Schema.Struct({
	dryRun: Schema.optional(Schema.Boolean),
	harness: Schema.optional(HarnessSchema),
	specs: Schema.optional(
		Schema.Array(
			Schema.Union([
				Schema.String,
				Schema.Struct({ spec: Schema.String, skipped: Schema.Literal(true) }),
			]),
		),
	),
	ecosystem: Schema.optional(Schema.String),
	inputs: Schema.optional(
		Schema.Array(
			Schema.Struct({
				kind: Schema.Literals(["file", "lockfile"]),
				registration: Schema.optional(Schema.String),
			}),
		),
	),
	options: Schema.optional(
		Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
	),
	capabilities: Schema.optional(Schema.Record(Schema.String, Strings)),
	hostFeatures: Schema.optional(Strings),
	experimental: Schema.optional(Strings),
	experimentalPolicy: Schema.optional(Schema.Literals(["warn", "deny"])),
	experimentalStrict: Schema.optional(Schema.Boolean),
});
const isRequest = Schema.is(RequestSchema);

/**
 * Bare specs and inputs use `ecosystem` or the host default. Mark a spec
 * skipped only when its condition is already known. A file still needs
 * discovery. A lockfile here means a confirmed source of packages.
 *
 * Supply serialized options and requested capabilities by registration or
 * alias. Host features use their local IDs. Each experimental selector
 * acknowledges one gate, a namespace (`py:*`) or all gates (`*`).
 * @since next
 */
export type InspectionRequest = typeof RequestSchema.Type;

export type Registration = {
	readonly name: string;
	readonly aliases: readonly string[];
	readonly experimental: boolean;
	readonly plugin: Pick<Plugin.Any, "metadata" | "settings">;
};

export type InputDiagnostic = {
	readonly severity: "error";
	readonly code:
		| "input_invalid"
		| "unknown_registration"
		| "duplicate_namespace"
		| "unknown_setting"
		| "unknown_capability"
		| "unknown_host_feature";
	readonly source: keyof InspectionRequest;
	readonly index?: number;
	readonly registration?: string;
};

export type Route = {
	readonly id: number;
	readonly raw: string;
	readonly spec: string;
	readonly registration: string;
	readonly skipped: boolean;
};

function routeSpecs(
	names: ReadonlyMap<string, string>,
	fallback: string | undefined,
	specs: NonNullable<InspectionRequest["specs"]>,
	errors: InputDiagnostic[],
) {
	const routes: Route[] = [];
	for (const [id, input] of specs.entries()) {
		const raw = typeof input === "string" ? input : input.spec;
		const prefix = prefixedEcosystemId(
			raw,
			(name) => names.has(name) && !raw.startsWith(name + "://"),
		);
		const registration = prefix === undefined ? fallback : names.get(prefix);
		const spec = prefix === undefined ? raw : raw.slice(prefix.length + 1);
		if (!spec.trim()) {
			errors.push({ severity: "error", code: "input_invalid", source: "specs", index: id });
		} else if (registration !== undefined) {
			routes.push({ id, raw, spec, registration, skipped: typeof input !== "string" });
		}
	}
	return routes;
}

function namespaces<T>(
	names: ReadonlyMap<string, string>,
	source: "options" | "capabilities",
	values: Readonly<Record<string, T>>,
	errors: InputDiagnostic[],
) {
	const result = new Map<string, T>();
	for (const [index, [name, value]] of Object.entries(values).entries()) {
		const registration = names.get(name);
		if (!registration) {
			errors.push({ severity: "error", code: "unknown_registration", source, index });
		} else if (result.has(registration)) {
			errors.push({ severity: "error", code: "duplicate_namespace", source, registration });
		} else {
			result.set(registration, value);
		}
	}
	return result;
}

export type Group = {
	readonly registration: string;
	readonly experimental: boolean;
	readonly metadata: Plugin.Any["metadata"];
	readonly requestIds: number[];
	lockfile: boolean;
	file: boolean;
};

export type RoutedGroup = Group & { readonly settings: Plugin.Any["settings"] };

function groupFor({ name, plugin, experimental }: Registration): RoutedGroup {
	return {
		registration: name,
		experimental,
		metadata: plugin.metadata,
		settings: plugin.settings,
		requestIds: [],
		lockfile: false,
		file: false,
	};
}

function groupInputs(
	groups: Map<string, Group>,
	routes: readonly Route[],
	inputs: NonNullable<InspectionRequest["inputs"]>,
	names: ReadonlyMap<string, string>,
	fallback: string | undefined,
	errors: InputDiagnostic[],
) {
	for (const route of routes) {
		if (!route.skipped) groups.get(route.registration)?.requestIds.push(route.id);
	}
	for (const [index, input] of inputs.entries()) {
		const name = input.registration === undefined ? fallback : names.get(input.registration);
		const group = name === undefined ? undefined : groups.get(name);
		if (group) group[input.kind] = true;
		else
			errors.push({
				severity: "error",
				code: "unknown_registration",
				source: "inputs",
				index,
			});
	}
}

export function routeRequest(
	request: InspectionRequest,
	registrations: readonly Registration[],
	names: ReadonlyMap<string, string>,
	fallback: string,
) {
	if (!isRequest(request)) throw new TypeError("Expected an in-memory inspection request");
	const errors: InputDiagnostic[] = [];
	const selected = names.get(request.ecosystem ?? fallback);
	if (!selected)
		errors.push({ severity: "error", code: "unknown_registration", source: "ecosystem" });
	const { specs = [] } = request;
	const inputs = [...(request.inputs ?? [])];
	if ("lockfile" in request && request.lockfile !== undefined) inputs.push({ kind: "lockfile" });
	if (!specs.length && !inputs.length)
		errors.push({ severity: "error", code: "input_invalid", source: "specs" });
	const routes = routeSpecs(names, selected, specs, errors);
	const groups = new Map(registrations.map((entry) => [entry.name, groupFor(entry)]));
	groupInputs(groups, routes, inputs, names, selected, errors);
	const options = namespaces(names, "options", request.options ?? {}, errors);
	const capabilities = namespaces(names, "capabilities", request.capabilities ?? {}, errors);
	return { selected, routes, groups, options, capabilities, errors };
}
