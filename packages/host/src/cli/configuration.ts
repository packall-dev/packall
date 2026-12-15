import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { ConfigError, ConfigIssue } from "../config-files.js";
import type { Parsed, Surface } from "./command.js";
import type { Config } from "./config.js";
import { redactCredentials } from "./format.js";
import { selectorsOf } from "./input/experimental.js";
import { InputError } from "./input/input-error.js";
import { settingHint, type BundleCommandInput } from "./plugin.js";
import { routeFlags } from "./settings.js";
import { relativeToCwd } from "./summary.js";
import type { Tty } from "./tty.js";

type RoutedFlags = Effect.Success<ReturnType<typeof routeFlags>>;

function listError(issue: ConfigIssue, command: BundleCommandInput<unknown>, flags: RoutedFlags) {
	const [group, id, field] = issue.path;
	if (issue.source !== "cli" || group !== "plugins" || typeof field !== "string") return;
	const entry = command.ecosystems.find((item) => item.id === id);
	if (!entry?.listErrors || !Object.hasOwn(entry.listErrors, field)) return;
	const option = entry.plugin.metadata.options.find((item) => item.name === field);
	if (!option || option.secret) return;
	const values = flags.plugins[entry.id]?.[field];
	if (Array.isArray(values) && values.every((value) => typeof value === "string")) {
		const detail = entry.listErrors[field]?.(values);
		if (detail) return new InputError(settingHint(entry, flags.primary, detail.message));
	}
	return undefined;
}

function explain(error: ConfigError, command: BundleCommandInput<unknown>, flags: RoutedFlags) {
	for (const issue of error.issues ?? []) {
		const detail = listError(issue, command, flags);
		if (detail) return detail;
	}
	return error;
}

function echoFlags(parsed: Parsed, flags: RoutedFlags, tty: Tty.Service, companion = false) {
	const configPath = Option.getOrUndefined(parsed.config);
	const echo: string[] = [];
	if (configPath !== undefined) echo.push("--config", relativeToCwd(configPath, tty));
	if (parsed.noConfig) echo.push("--no-config");
	if (Option.contains(parsed.prod, false)) echo.push("--no-prod");
	if (Option.contains(parsed.registryFallback, false)) echo.push("--no-registry-fallback");
	if (Option.isSome(parsed.experimentalPolicy))
		echo.push("--experimental-policy", parsed.experimentalPolicy.value);
	if (parsed.experimentalStrict) echo.push("--experimental-strict");
	// A companion can compose other plugins that make even a working flat alias ambiguous.
	for (const { key, qualified, value, path } of flags.echo)
		echo.push(...settingArguments(companion ? qualified : key, value, path, tty));
	return echo;
}

function settingArguments(
	key: string,
	value: unknown,
	path: boolean | undefined,
	tty: Tty.Service,
) {
	const values = Array.isArray(value) ? value : [value];
	return values.flatMap((item) => {
		if (typeof item === "boolean") return [item ? "--" + key : "--no-" + key];
		const text = path ? relativeToCwd(String(item), tty) : redactCredentials(String(item));
		return text.startsWith("-") ? [`--${key}=${text}`] : ["--" + key, text];
	});
}

// A registry override for an unused ecosystem is reported, never opened.
function omitUnusedRegistries(
	flags: RoutedFlags,
	command: BundleCommandInput<unknown>,
	named: ReadonlySet<string>,
) {
	for (const { id, registrySetting } of command.ecosystems) {
		const own = flags.plugins[id];
		if (own && registrySetting && !named.has(id) && !flags.files.has(id))
			delete own[registrySetting];
	}
}

export function configure(
	parsed: Parsed,
	command: BundleCommandInput<unknown>,
	surface: Surface,
	tty: Tty.Service,
) {
	return Effect.gen(function* () {
		const { host, settings } = surface;
		const raw = [
			...parsed.specs.filter((value): value is string => typeof value === "string"),
			...parsed.spec,
		];
		const requested = Option.getOrElse(parsed.ecosystem, () => host.default);
		const routes = host.inspect({ ecosystem: requested, specs: raw });
		const primary = routes.default ?? host.default;
		const flags = yield* routeFlags(settings, parsed, primary);
		const named = new Set(routes.routes.map((route) => route.registration));
		if (!parsed.specFile.length) omitUnusedRegistries(flags, command, named);
		// A spec list or a file whose reader is unknown may need any registration.
		const candidates =
			parsed.specFile.length || flags.files.size ? undefined : new Set([primary, ...named]);
		const selectors = selectorsOf(parsed.experimental, surface.features);
		const configPath = Option.getOrUndefined(parsed.config);
		const resolved = yield* host
			.resolveConfig({
				cwd: tty.cwd,
				userConfigDir: tty.userConfigDir,
				homeDir: tty.homeDir,
				config: configPath,
				noConfig: parsed.noConfig,
				cli: {
					prod: Option.getOrUndefined(parsed.prod),
					platform: parsed.platform.length ? parsed.platform : undefined,
					registryFallback: Option.getOrUndefined(parsed.registryFallback),
					requestTimeoutMs: Option.getOrUndefined(parsed.timeout),
					retries: Option.getOrUndefined(parsed.retries),
					experimental: parsed.experimental.length ? selectors.names : undefined,
					experimentalPolicy: Option.getOrUndefined(parsed.experimentalPolicy),
					plugins: flags.plugins,
				},
			})
			.pipe(Effect.mapError((error) => explain(error, command, flags)));
		const { harness } = resolved;
		const { name: programName } = command;
		const source = flags.files.get(primary);
		const config: Config = {
			...parsed,
			ecosystem: Option.some(primary),
			program:
				command.default === undefined
					? { name: programName, ecosystem: primary }
					: { name: programName },
			specs: raw.map((spec, id) => {
				const route = routes.routes.find((r) => r.id === id);
				return route && route.spec !== spec ? route.registration + ":" + route.spec : spec;
			}),
			file: Option.fromUndefinedOr(source?.file),
			lockfile: source?.lockfile ?? "detect",
			registry: flags.registry.map(({ value }) => value),
			ecosystemFlags: resolved.plugins,
			prod: harness.prod,
			platform: harness.platform,
			registryFallback: harness.registryFallback,
			retries: harness.retries,
			timeout: harness.requestTimeoutMs,
			experimental: harness.experimental,
		};
		const echo = echoFlags(parsed, flags, tty);
		return {
			config,
			primary,
			files: flags.files,
			registries: flags.registry,
			names: settings.names,
			gated: surface.gated,
			echo,
			companionEcho:
				command.companion === undefined ? undefined : echoFlags(parsed, flags, tty, true),
			resolved,
			candidates,
			explicitSelectors: parsed.experimental.length ? harness.experimental : undefined,
			maskedSelector: selectors.masked,
		};
	});
}
