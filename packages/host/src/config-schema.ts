import * as JsonSchema from "effect/JsonSchema";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import * as SchemaRepresentation from "effect/SchemaRepresentation";

import { Setting } from "@packall/plugin";
import { configShape } from "./config.js";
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

// Decoding can narrow a branch after the encoded check. Effect also exports
// non-finite numbers as string alternatives that a JSON file cannot supply as numbers.
function approximate(ast: SchemaAST.AST, scalar: Setting.Scalar): boolean {
	if (ast.encoding) return true;
	const branch = (member: SchemaAST.AST) => approximate(member, scalar);
	switch (ast._tag) {
		case "Number":
			return scalar.type === "string";
		case "Union":
			return ast.types.some(branch);
		case "Arrays":
			return ast.elements.some(branch) || ast.rest.some(branch);
		default:
			return false;
	}
}

function constraints(node: Node, inclusive: boolean): Node {
	const result: Node = Object.create(null);
	for (const [keyword, value] of Object.entries(node)) {
		const key = inclusive && keyword === "oneOf" ? "anyOf" : keyword;
		if (annotations.has(key)) continue;
		if (Predicate.isObject(value)) result[key] = constraints(value, inclusive);
		else if (Array.isArray(value))
			result[key] = value.map((item: unknown) =>
				Predicate.isObject(item) ? constraints(item, inclusive) : item,
			);
		else result[key] = value;
	}
	return result;
}

function project(field: Setting.Field): Node {
	if (field.secret) return {};
	const input = Setting.inputSchema(field);
	try {
		const encoded = SchemaRepresentation.toRepresentation(Schema.toEncoded(input).ast, {
			referencePolicy: () => undefined,
		});
		// Recursive definitions can repeat a suppressed value outside the field.
		if (Object.keys(encoded.references).length) return {};
		const { schema } = SchemaRepresentation.toJsonSchemaDocument(encoded, {
			generateDescriptions: false,
		});
		const scalar = field.hint.type === "array" ? field.hint.items : field.hint;
		return constraints(schema, approximate(input.ast, scalar));
	} catch {
		// Effect can accept inputs JSON Schema cannot describe, such as symbol keys.
		return {};
	}
}

// A bare type branch already covers every value allowed by the serialized kind.
function coversKind(branch: unknown, hint: Setting.Scalar) {
	if (!Predicate.isObject(branch) || Object.keys(branch).length !== 1) return false;
	return branch["type"] === hint.type || (hint.type === "integer" && branch["type"] === "number");
}

// The serialized shape check also applies to codecs accepting a wider input, e.g. unknown.
function applyScalar(node: Node, hint: Setting.Scalar) {
	node["type"] = hint.type;
	if (Array.isArray(node["anyOf"]) && node["anyOf"].some((branch) => coversKind(branch, hint)))
		delete node["anyOf"];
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

export function configSchema(
	settings: Setting.Fields,
	registrations: readonly Registration[],
): Node {
	const secrets = secretValues();
	secrets.remember(settings, {});
	for (const { plugin } of registrations) secrets.remember(plugin.settings, {});
	const safe = (value: unknown): boolean => {
		if (Array.isArray(value)) return value.every(safe);
		if (Predicate.isObject(value))
			return Object.entries(value).every(
				([key, child]) =>
					safeMetadata(key) &&
					((key === "type" && typeof child === "string") || safe(child)),
			);
		return typeof value !== "string" || (!secrets.contains(value) && safeMetadata(value));
	};
	const describe = (node: Node, description?: string) => {
		if (description && !secrets.contains(description) && safeMetadata(description, "help"))
			node["description"] = description;
		return node;
	};
	const input = (field: Setting.Field) => {
		const projected = project(field);
		// Check every use of a codec, even when only one field declares its literal as a default.
		const node: Node = safe(projected) ? projected : {};
		applyHint(node, field.hint);
		if (field.secret) node["writeOnly"] = true;
		else if (field.fallback !== undefined && safe(field.fallback))
			node["default"] = field.fallback;
		return describe(node, field.description);
	};
	const shape = configShape<Node>(
		settings,
		registrations,
		describe({ type: "string" }, "Editor schema reference. Packall never fetches it."),
		input,
		(properties, description) =>
			describe({ type: "object", properties, additionalProperties: false }, description),
	);
	return { $schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12, ...shape };
}
