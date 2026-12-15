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

function pathText(value: string) {
	// Below a UNC host, @scope is a path component. Keep checking the host for userinfo.
	if (/^[/\\]{2}[^/\\\s@]+[/\\][^/\\]/.test(value) && !/[:?#]/.test(value)) return value.slice(2);
	// A drive prefix is not a URL scheme. Still check for credentials inside the path.
	return value.replace(/^[a-z]:(?=[/\\])/i, "");
}

export function safeConfigText(value: string, path = false) {
	const text = path ? pathText(value) : value;
	return safeMetadata(text) && redactCredentials(text) === text;
}

export function safeSchemaReference(value: string) {
	if (value.includes("?") || !safeConfigText(value)) return false;
	const hash = value.indexOf("#");
	if (hash < 0) return true;
	// Local schemas can name an anchor or a JSON Pointer. URL fragments may carry tokens.
	const fragment = value.slice(hash + 1);
	if (!fragment.startsWith("/")) return !fragment || /^[a-z_][\w.-]*$/i.test(fragment);
	try {
		// Check the decoded tokens so encoding cannot hide a query or credentials.
		const pointer = decodeURIComponent(fragment);
		return /^\/[\p{L}\p{M}\p{N}_./$~@ -]*$/u.test(pointer) && safeConfigText(pointer);
	} catch {
		return false;
	}
}

function include(view: View, source: ConfigOrigin) {
	if (view === "run") return true;
	if (view === "files") return source.kind !== "default" && source.kind !== "cli";
	return source.kind === "project" || source.kind === "explicit" || source.kind === "cli";
}

function rebase(view: Destination, value: unknown) {
	const relative = (item: unknown) => {
		if (typeof item !== "string" || !item.trim()) return item;
		const { path, directory } = view;
		const candidate = path.relative(directory, item).split(path.sep).join("/") || ".";
		// Windows can return a relative path that cannot climb out of the destination share.
		return path.resolve(directory, candidate) === item
			? candidate
			: item.split(path.sep).join("/");
	};
	return Array.isArray(value) ? value.map(relative) : relative(value);
}

function redactions(resolved: ResolvedConfig, host: Surface["host"]) {
	const secrets = secretValues();
	for (const { name, plugin } of host.registrations) {
		secrets.remember(plugin.settings, {});
		secrets.remember(plugin.settings, resolved.plugins[name] ?? {});
		for (const layer of resolved.layers)
			secrets.remember(plugin.settings, layer.plugins[name] ?? {});
	}
	const safe = (value: unknown, isPath: boolean) =>
		typeof value !== "string" || (safeConfigText(value, isPath) && !secrets.contains(value));
	const path = (value: string) => (safe(value, true) ? value : "<redacted>");
	return {
		path,
		schema: (uri: string | undefined) =>
			uri !== undefined && safeSchemaReference(uri) && !secrets.contains(uri)
				? uri
				: undefined,
		origin: (source: ConfigOrigin) =>
			"path" in source ? { ...source, path: path(source.path) } : source,
		// A list replaces the whole lower layer. Dropping individual entries changes its meaning.
		safe: (value: unknown, isPath = false) =>
			Array.isArray(value) ? value.every((item) => safe(item, isPath)) : safe(value, isPath),
	};
}

function schemaReference(resolved: ResolvedConfig, view: View) {
	if (typeof view === "string") return resolved.schema;
	return resolved.layers.find((layer) => layer.kind !== "user")?.schema ?? view.schemaUri;
}

export function configOutput(
	resolved: ResolvedConfig,
	{ host }: Pick<Surface, "host">,
	view: View,
) {
	const redact = redactions(resolved, host);
	const saving = typeof view !== "string";
	function serialize(value: unknown, field?: Setting.Field) {
		if (!redact.safe(value, field?.path)) return saving ? undefined : "<redacted>";
		return saving && field?.path ? rebase(view, value) : value;
	}
	function project(
		values: Readonly<Record<string, unknown>>,
		sources: Readonly<Record<string, ConfigOrigin>>,
		fields: Setting.Fields = {},
	) {
		const result: Record<string, unknown> = Object.create(null);
		const origins: Record<string, ConfigOrigin> = Object.create(null);
		for (const [name, source] of Object.entries(sources)) {
			const field = fields[name];
			if (!include(view, source) || field?.secret) continue;
			const value = serialize(values[name], field);
			if (value === undefined) continue;
			result[name] = value;
			origins[name] = redact.origin(source);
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
	const $schema = redact.schema(schemaReference(resolved, view));
	if (saving)
		return { $schema, ...harness.result, ...(Object.keys(plugins).length ? { plugins } : {}) };
	return {
		$schema,
		harness: harness.result,
		plugins,
		sources: { harness: harness.origins, plugins: origins },
		layers: resolved.layers.map(({ kind, path }) => ({
			kind,
			path: redact.path(path),
		})),
	};
}
