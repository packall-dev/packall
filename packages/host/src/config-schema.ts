import * as JsonSchema from "effect/JsonSchema";
import * as Predicate from "effect/Predicate";
import * as SchemaRepresentation from "effect/SchemaRepresentation";

import type { Setting } from "@packall/plugin";
import { composeConfigSchema } from "./config.js";
import { safeMetadata } from "./events.js";
import type { Registration } from "./routing.js";
import { secretValues } from "./secrets.js";

type Node = JsonSchema.JsonSchema;

// Codec annotations describe the validator. Only the descriptor publishes help and defaults.
const annotations = new Set([
	"default",
	"examples",
	"title",
	"description",
	"readOnly",
	"writeOnly",
	"contentEncoding",
	"contentMediaType",
	"contentSchema",
]);

function constraints(node: Node): Node {
	const result: Node = Object.create(null);
	for (const [key, value] of Object.entries(node)) {
		if (annotations.has(key)) continue;
		if (Predicate.isObject(value)) result[key] = constraints(value);
		else if (Array.isArray(value))
			result[key] = value.map((item: unknown) =>
				Predicate.isObject(item) ? constraints(item) : item,
			);
		else result[key] = value;
	}
	return result;
}

function propertiesOf(node: Node): Node {
	const properties = node["properties"];
	if (!Predicate.isObject(properties)) throw new TypeError("Expected configuration properties");
	return properties;
}

function property(properties: Node, name: string): Node {
	const child = properties[name];
	if (!Predicate.isObject(child)) throw new TypeError(`Missing configuration property "${name}"`);
	return child;
}

// The serialized shape check also applies to codecs accepting a wider input, e.g. unknown.
function applyScalar(node: Node, hint: Setting.Scalar) {
	node["type"] = hint.type;
	if (hint.type === "integer") {
		node["minimum"] = Math.max(
			Number.MIN_SAFE_INTEGER,
			typeof node["minimum"] === "number" ? node["minimum"] : -Infinity,
		);
		node["maximum"] = Math.min(
			Number.MAX_SAFE_INTEGER,
			typeof node["maximum"] === "number" ? node["maximum"] : Infinity,
		);
	}
}

function applyHint(node: Node, hint: Setting.Hint) {
	if (hint.type !== "array") return applyScalar(node, hint);
	node["type"] = "array";
	if (Array.isArray(node["prefixItems"])) {
		for (const item of node["prefixItems"])
			if (Predicate.isObject(item)) applyScalar(item, hint.items);
	}
	if (node["items"] !== false) {
		const items = Predicate.isObject(node["items"]) ? node["items"] : {};
		applyScalar(items, hint.items);
		node["items"] = items;
	}
}

function metadata(settings: Setting.Fields, registrations: readonly Registration[]) {
	const secrets = secretValues();
	secrets.remember(settings, {});
	for (const { plugin } of registrations) secrets.remember(plugin.settings, {});
	const safe = (value: unknown): boolean => {
		if (Array.isArray(value)) return value.every(safe);
		return typeof value !== "string" || (!secrets.contains(value) && safeMetadata(value));
	};
	const describe = (node: Node, description?: string) => {
		if (description && safe(description)) node["description"] = description;
	};
	const annotate = (properties: Node, fields: Setting.Fields) => {
		for (const [name, field] of Object.entries(fields)) {
			const child = property(properties, name);
			const cleaned = constraints(child);
			applyHint(cleaned, field.hint);
			describe(cleaned, field.description);
			if (field.secret) cleaned["writeOnly"] = true;
			else if (field.fallback !== undefined && safe(field.fallback))
				cleaned["default"] = field.fallback;
			properties[name] = cleaned;
		}
	};
	return { annotate, describe };
}

export function configSchema(
	settings: Setting.Fields,
	registrations: readonly Registration[],
): Node {
	const input = composeConfigSchema(settings, registrations, true);
	// Canonical JSON codecs can turn non-finite numbers into strings and lose numeric checks.
	const encoded = SchemaRepresentation.toRepresentation(input.ast, {
		referencePolicy: () => undefined,
	});
	const { schema, definitions } = SchemaRepresentation.toJsonSchemaDocument(encoded, {
		onExcessProperty: "error",
		generateDescriptions: false,
	});
	const { annotate, describe } = metadata(settings, registrations);
	const properties = propertiesOf(schema);
	annotate(properties, settings);
	describe(property(properties, "$schema"), "Editor schema reference. Packall never fetches it.");
	const plugins = property(properties, "plugins");
	describe(plugins, "Settings by registration name.");
	for (const { name, plugin } of registrations) {
		const entry = property(propertiesOf(plugins), name);
		describe(entry, plugin.metadata.description);
		if (Object.keys(plugin.settings).length) annotate(propertiesOf(entry), plugin.settings);
	}
	return {
		$schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
		...schema,
		...(Object.keys(definitions).length ? { $defs: constraints(definitions) } : {}),
	};
}
