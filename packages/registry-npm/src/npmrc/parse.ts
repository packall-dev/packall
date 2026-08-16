/**
 * `.npmrc` parsing.
 *
 * Pure string handling — no IO, no Effect. The caller supplies file contents,
 * which keeps every rule in here testable with a literal.
 */
import type { NpmrcConfig } from "./types.js";

export const emptyNpmrc: NpmrcConfig = { entries: new Map() };

/**
 * Parses `.npmrc` content.
 *
 * Handles the subset that matters: `key=value`, `#`/`;` comments, quoted
 * values, and `${VAR}` expansion from the environment. Section headers
 * (`[section]`) are ignored rather than rejected — npm does not use them, but
 * hand-edited files occasionally contain them.
 *
 * `env` is required rather than defaulting to `process.env`. A default would
 * read as harmless and then, somewhere without a `process`, silently expand
 * every `${NPM_TOKEN}` to nothing — producing an `Authorization` header built
 * from an empty string and a 401 that explains none of it.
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

		// npm's array keys — `ca[]` is the one that matters here — may appear more
		// than once, and each line is another entry rather than a correction of
		// the previous one. Accumulating keeps the flat map shape while holding on
		// to all of them; last-wins would drop a CA, and a half-built chain fails
		// the handshake with a message about a *certificate*, pointing nowhere
		// near the line that caused it.
		const previous = key.endsWith("[]") ? entries.get(key) : undefined;
		entries.set(key, previous === undefined ? value : `${previous}\n${value}`);
	}

	return { entries };
};

/**
 * Merges configs, earliest-wins.
 *
 * Call with the most specific source first: project `.npmrc`, then user, then
 * global. That ordering matches npm's precedence.
 */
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
 * Expands `${VAR}` references.
 *
 * An unset variable expands to the empty string, matching npm. That is
 * deliberately quiet: a `.npmrc` committed to a repo routinely references a
 * token that only exists in CI, and erroring on it would break local `--help`.
 */
const expandEnv = (value: string, env: Readonly<Record<string, string | undefined>>): string =>
	value.replace(/\$\{([^}]+)\}/g, (_, name: string) => env[name] ?? "");
