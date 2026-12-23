import type { NpmrcConfig } from "./types.js";

export const emptyNpmrc: NpmrcConfig = { entries: new Map() };

/**
 * Parses `key=value` lines, `#` and `;` comments, quoted values, and `${VAR}` expansion from `env`.
 * Section headers are ignored.
 *
 * `env` is required because a default that found no `process` would expand every `${NPM_TOKEN}` to
 * nothing, and the registry would answer 401.
 */
export const parseNpmrc = (
	content: string,
	env: Readonly<Record<string, string | undefined>>,
): NpmrcConfig => {
	const entries = new Map<string, string>();

	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.length === 0) continue;
		if (line.startsWith("#") || line.startsWith(";")) continue;
		if (line.startsWith("[") && line.endsWith("]")) continue;

		const eq = line.indexOf("=");
		if (eq === -1) continue;

		const key = line.slice(0, eq).trim();
		if (key.length === 0) continue;

		const value = expandEnv(unquote(line.slice(eq + 1).trim()), env);

		// npm's array keys, such as `ca[]`, may appear more than once, and each line adds an entry.
		// Keeping only the last would drop a CA and fail the handshake with an error that does not
		// point here.
		const previous = key.endsWith("[]") ? entries.get(key) : undefined;
		entries.set(key, previous === undefined ? value : `${previous}\n${value}`);
	}

	return { entries };
};

/** The earliest config wins, so pass the most specific first: project, then user, then global. */
export const mergeNpmrc = (...configs: ReadonlyArray<NpmrcConfig>): NpmrcConfig => {
	const entries = new Map<string, string>();
	for (const config of configs) {
		for (const [key, value] of config.entries) {
			if (!entries.has(key)) entries.set(key, value);
		}
	}
	return { entries };
};

const unquote = (value: string): string => {
	if (value.length < 2) return value;
	const first = value[0];
	const last = value[value.length - 1];
	const quoted = (first === '"' && last === '"') || (first === "'" && last === "'");
	return quoted ? value.slice(1, -1) : value;
};

/**
 * An unset variable expands to the empty string, as in npm: a committed `.npmrc` can reference a
 * token that only exists in CI.
 */
const expandEnv = (value: string, env: Readonly<Record<string, string | undefined>>): string =>
	value.replace(/\$\{([^}]+)\}/g, (_, name: string) => env[name] ?? "");
