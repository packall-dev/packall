import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { HarnessOptions } from "./run-inputs.js";
import * as Setting from "./setting.js";

const CatalogIdSchema = Schema.TemplateLiteral([Schema.String, ":", Schema.String]).check(
	Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/),
);
const DisplaySchema = Schema.Struct({
	icon: Schema.optionalKey(
		Schema.Union([Schema.Literals(["package", "boxes"]), CatalogIdSchema]),
	),
	color: Schema.optionalKey(Schema.Literals(["red", "blue"])),
});
const validDisplay = Schema.is(DisplaySchema);

type Feature = {
	/** Local to the implementation. The host qualifies it with the registration name. */
	readonly id: string;
	readonly settings?: readonly string[];
	readonly capabilities?: readonly string[];
};

/**
 * `id` identifies the implementation independently of the name under which
 * a host registers it. Examples are unprefixed specs. Each experimental feature
 * names one or more settings or capabilities declared by this implementation.
 * @since next
 */
export type Details = {
	readonly id: string;
	readonly version: string;
	readonly description: string;
	/** Optional discovery hints. Hosts choose local artwork and colors and can ignore either hint. */
	readonly display?: typeof DisplaySchema.Type;
	/** A public HTTP or HTTPS URL without credentials. */
	readonly documentation?: string;
	readonly examples?: readonly string[];
	readonly capabilities?: readonly string[];
	readonly harness?: readonly (keyof HarnessOptions)[];
	readonly experimental?: readonly Feature[];
};

const namePattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * IDs and registration names use the same lowercase, hyphen-separated spelling.
 * @since next
 */
export function validateId(id: string, label = "plugin ID") {
	if (typeof id !== "string" || !namePattern.test(id)) {
		throw new TypeError(`Invalid ${label}. Use a lowercase name such as "my-plugin"`);
	}
}

const nonempty = (value: string) => typeof value === "string" && value.trim().length > 0;

function list<T extends string>(values: readonly T[] = [], label: string) {
	if (!Array.isArray(values)) throw new TypeError(`Expected a list of ${label}`);
	const seen = new Set<T>();
	for (const value of values) {
		if (!nonempty(value)) throw new TypeError(`Expected nonempty ${label}`);
		if (seen.has(value)) throw new TypeError(`Duplicate ${label} entry "${value}"`);
		seen.add(value);
	}
	return Object.freeze([...seen]);
}

function references(
	values: readonly string[] | undefined,
	available: readonly string[],
	label: string,
) {
	const names = list(values, label);
	for (const name of names) {
		if (!available.includes(name)) throw new TypeError(`Unknown ${label} "${name}"`);
	}
	return names;
}

function featuresOf({ experimental = [], capabilities }: Details, settings: Setting.Fields) {
	if (!Array.isArray(experimental))
		throw new TypeError("Expected a list of experimental features");
	const ids = new Set<string>();
	return Object.freeze(
		Array.from(experimental, (feature: Feature) => {
			const id = feature?.id;
			validateId(id, "experimental feature ID");
			if (ids.has(id)) throw new TypeError(`Duplicate experimental feature "${id}"`);
			ids.add(id);
			const fields = references(
				feature.settings,
				Object.keys(settings),
				`setting for "${id}"`,
			);
			const supported = references(
				feature.capabilities,
				capabilities ?? [],
				`capability for "${id}"`,
			);
			if (fields.length + supported.length === 0) {
				throw new TypeError(
					`Experimental feature "${id}" must name a setting or capability`,
				);
			}
			return Object.freeze({ id, settings: fields, capabilities: supported });
		}),
	);
}

const harnessKeys = [
	"prod",
	"platforms",
	"requestTimeoutMs",
	"retries",
	"registryFallback",
] satisfies (keyof HarnessOptions)[];

function publicLink(value: string) {
	if (!nonempty(value) || !/^https?:\/\//.test(value) || !URL.canParse(value)) return false;
	const url = new URL(value);
	return url.username === "" && url.password === "";
}

function displayOf(details: Details): Details["display"] {
	if (!("display" in details)) return;
	const field = Object.getOwnPropertyDescriptor(details, "display");
	if (!field || !("value" in field)) throw new TypeError("Expected an own display value");
	return field.value === undefined ? undefined : parseDisplay(field.value);
}

/**
 * Read a display record from a manifest without loading plugin code. Returns a
 * frozen copy. Invalid fields and malformed Iconify IDs throw a TypeError.
 * Hosts decide which artwork is available for a well-formed ID.
 * @since next
 */
export function parseDisplay(display: unknown): typeof DisplaySchema.Type {
	if (typeof display !== "object" || display === null)
		throw new TypeError("Expected a display record");
	const prototype = Object.getPrototypeOf(display);
	if (prototype !== Object.prototype && prototype !== null)
		throw new TypeError("Expected a plain display record");

	const snapshot: Record<string, unknown> = {};
	for (const key of Reflect.ownKeys(display)) {
		if (key !== "icon" && key !== "color") throw new TypeError("Unknown display field");
		const property = Object.getOwnPropertyDescriptor(display, key);
		if (!property?.enumerable || !("value" in property))
			throw new TypeError("Expected display data");
		snapshot[key] = property.value;
	}
	if (!validDisplay(snapshot)) throw new TypeError("Invalid display icon or color");
	return Object.freeze(snapshot);
}

export function detailsOf(details: Details, settings: Setting.Fields, kind: "engine" | "manager") {
	const { id, version, description, documentation } = details;
	validateId(id, "implementation ID");
	if (!nonempty(version)) throw new TypeError(`Missing version for "${id}"`);
	if (!nonempty(description)) throw new TypeError(`Missing description for "${id}"`);
	if (documentation !== undefined && !publicLink(documentation)) {
		throw new TypeError(
			`Expected an HTTP or HTTPS documentation URL without credentials for "${id}"`,
		);
	}
	const display = displayOf(details);
	const capabilities = list(details.capabilities, "capabilities");
	for (const name of capabilities) validateId(name, "capability");
	const harness = list(details.harness, "harness options");
	for (const key of harness) {
		if (!harnessKeys.includes(key)) throw new TypeError(`Unknown harness option "${key}"`);
	}
	const options = Effect.runSync(Setting.describe(settings));
	if (options.some(({ option }) => option === "spec")) {
		throw new TypeError('The host reserves "spec" for package requests');
	}
	return Object.freeze({
		id,
		version,
		description,
		kind,
		...(display === undefined ? {} : { display }),
		...(documentation === undefined ? {} : { documentation }),
		examples: list(details.examples, "examples"),
		capabilities,
		harness,
		experimental: featuresOf(details, settings),
		options: Object.freeze(options.map((option) => Object.freeze(option))),
	});
}

const ScalarSchema = Schema.Struct({ type: Schema.Literals(["string", "boolean", "integer"]) });
const validDescriptor = Schema.is(
	Schema.Struct({
		hint: Schema.Union([
			ScalarSchema,
			Schema.Struct({ type: Schema.Literal("array"), items: ScalarSchema }),
		]),
		secret: Schema.optional(Schema.Boolean),
		path: Schema.optional(Schema.Boolean),
		description: Schema.optional(Schema.String),
		group: Schema.optional(Schema.String),
	}),
);

function hasValidator(field: Setting.Field) {
	const standard = field.schema?.["~standard"];
	return (
		standard?.version === 1 &&
		typeof standard.vendor === "string" &&
		typeof standard.validate === "function"
	);
}

function snapshotField(name: string, field: Setting.Field) {
	if (!validDescriptor(field) || typeof field.pipe !== "function" || !hasValidator(field)) {
		throw new TypeError(`Invalid setting "${name}". Use a Setting descriptor`);
	}
	const hint =
		field.hint.type === "array"
			? Object.freeze({
					type: field.hint.type,
					items: Object.freeze({ type: field.hint.items.type }),
				})
			: Object.freeze({ type: field.hint.type });
	const fallback = Array.isArray(field.fallback)
		? Object.freeze([...field.fallback])
		: field.fallback;
	return Object.freeze({
		...field,
		hint,
		fallback,
		schema: field.schema,
		pipe: field.pipe,
		secret: field.secret,
	});
}

/**
 * Copies and freezes descriptors without invoking validators. Use
 * `Setting.describe` to check the resulting names and defaults together.
 * @since next
 */
export function settingsOf(settings: Setting.Fields = {}): Setting.Fields {
	if (
		!Predicate.isObject(settings) ||
		Object.prototype.toString.call(settings) !== "[object Object]"
	) {
		throw new TypeError("Expected a record of settings");
	}
	const entries = Object.entries(settings);
	if (entries.length !== Reflect.ownKeys(settings).length) {
		throw new TypeError("Setting names must be enumerable string keys");
	}
	return Object.freeze(
		Object.fromEntries(entries.map(([name, field]) => [name, snapshotField(name, field)])),
	);
}
