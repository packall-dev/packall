import type * as Path from "effect/Path";

import type { Setting } from "@packall/plugin";
import type { ConfigOrigin, ResolvedConfig } from "../config.js";
import { safeMetadata } from "../events.js";
import { secretValues } from "../secrets.js";
import type { Surface } from "./command.js";
import { redactCredentials } from "./format.js";

type Destination = {
	readonly directory: string;
	readonly path: Path.Path;
	readonly schemaUri?: string | undefined;
};
type View = "files" | "run" | Destination;

export function safeConfigText(value: string) {
	return safeMetadata(value) && redactCredentials(value) === value;
}

export function safeSchemaReference(value: string) {
	return !/[?#]/.test(value) && safeConfigText(value);
}

function include(view: View, source: ConfigOrigin) {
	if (view === "run") return true;
	if (view === "files") return source.kind !== "default" && source.kind !== "cli";
	return source.kind === "project" || source.kind === "explicit" || source.kind === "cli";
}

function rebase(view: Destination, value: unknown) {
	const relative = (item: unknown) => {
		if (typeof item !== "string" || !item.trim()) return item;
		const path = view.path.relative(view.directory, item);
		return path.split(view.path.sep).join("/") || ".";
	};
	return Array.isArray(value) ? value.map(relative) : relative(value);
}

export function configOutput(resolved: ResolvedConfig, { host }: Surface, view: View) {
	const secrets = secretValues();
	for (const { name, plugin } of host.registrations) {
		secrets.remember(plugin.settings, {});
		secrets.remember(plugin.settings, resolved.plugins[name] ?? {});
		for (const layer of resolved.layers)
			secrets.remember(plugin.settings, layer.plugins[name] ?? {});
	}
	const safe = (value: unknown) =>
		typeof value !== "string" || (safeConfigText(value) && !secrets.contains(value));
	const saving = typeof view !== "string";
	function project(
		values: Readonly<Record<string, unknown>>,
		sources: Readonly<Record<string, ConfigOrigin>>,
		fields?: Setting.Fields,
	) {
		const result: Record<string, unknown> = Object.create(null);
		const origins: Record<string, ConfigOrigin> = Object.create(null);
		for (const [name, source] of Object.entries(sources)) {
			const field = fields?.[name];
			if (!include(view, source) || field?.secret) continue;
			const value = values[name];
			// A list replaces the whole lower layer. Dropping individual entries changes its meaning.
			if (!(Array.isArray(value) ? value.every(safe) : safe(value))) {
				if (saving) continue;
				result[name] = "<redacted>";
			} else result[name] = saving && field?.path ? rebase(view, value) : value;
			origins[name] =
				"path" in source && !safe(source.path) ? { ...source, path: "<redacted>" } : source;
		}
		return { result, origins };
	}
	const harness = project(resolved.harness, resolved.sources.harness);
	const plugins: Record<string, Record<string, unknown>> = Object.create(null);
	const origins: Record<string, Record<string, ConfigOrigin>> = Object.create(null);
	for (const { name, plugin } of host.registrations) {
		const group = project(
			resolved.plugins[name] ?? {},
			resolved.sources.plugins[name] ?? {},
			plugin.settings,
		);
		if (!Object.keys(group.result).length) continue;
		plugins[name] = group.result;
		origins[name] = group.origins;
	}
	const reference = saving
		? (resolved.layers.find((layer) => layer.kind !== "user")?.schema ?? view.schemaUri)
		: resolved.schema;
	const $schema =
		reference !== undefined && safeSchemaReference(reference) && !secrets.contains(reference)
			? reference
			: undefined;
	if (saving)
		return { $schema, ...harness.result, ...(Object.keys(plugins).length ? { plugins } : {}) };
	return {
		$schema,
		harness: harness.result,
		plugins,
		sources: { harness: harness.origins, plugins: origins },
		layers: resolved.layers.map(({ kind, path }) => ({
			kind,
			path: safe(path) ? path : "<redacted>",
		})),
	};
}
