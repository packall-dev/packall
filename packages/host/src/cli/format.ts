import * as Duration from "effect/Duration";
import * as Redacted from "effect/Redacted";

import { formatBytes, InvalidSpecError } from "@packall/core";

/** `1536` -> `"1.5 KB"`, in the decimal units registries report. */
export const bytes = formatBytes;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * `93000` -> `"1m 33s"`, in at most two units.
 *
 * `Duration.format` renders every non-zero part, so the value is rounded first. Sub-second values
 * keep their own branch, because it renders zero as `"0"`.
 */
export const duration = (ms: number): string => {
	if (!Number.isFinite(ms) || ms < 0) return "?";
	if (ms < SECOND) return `${Math.round(ms)}ms`;
	return Duration.format(Duration.millis(quantize(ms)));
};

const quantize = (ms: number): number => {
	const rounded = Math.round(ms / SECOND) * SECOND;
	const unit = rounded >= DAY ? HOUR : rounded >= HOUR ? MINUTE : SECOND;
	return Math.floor(rounded / unit) * unit;
};

/**
 * `4200` -> `"4s"`. Whole seconds, so a counter redrawn ten times a second does not change on every
 * frame.
 */
export const seconds = (ms: number): string =>
	`${Number.isFinite(ms) ? Math.max(0, Math.floor(ms / SECOND)) : 0}s`;

export const pluralize = (count: number, singular: string, plural = `${singular}s`): string =>
	`${count} ${count === 1 ? singular : plural}`;

export const bar = (fraction: number, width = 24): string => {
	const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
	const filled = Math.round(clamped * width);
	return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
};

/**
 * Truncates to `width`, keeping the end, where package names are most distinctive:
 * `…-modules-commonjs` in `@babel/plugin-transform-modules-commonjs`.
 */
export const truncateStart = (value: string, width: number): string => {
	if (width <= 1) return value.slice(-width);
	return value.length <= width ? value : `…${value.slice(-(width - 1))}`;
};

export const fit = (value: string, width: number): string => {
	if (value.length === width) return value;
	return value.length < width ? value.padEnd(width) : truncateStart(value, width);
};

export const eta = (completed: number, total: number, elapsedMs: number): string | undefined => {
	if (completed <= 0 || total <= completed || elapsedMs <= 0) return;
	const perItem = elapsedMs / completed;
	return duration(perItem * (total - completed));
};

/** Where a URL may start in a value: a scheme and its colon. */
const SCHEME = /[a-z][a-z\d+.-]*:/gi;

/** Whether some URL in `text`, as the URL parser reads it, still holds credentials. */
const holdsCredentials = (text: string): boolean =>
	Array.from(text.matchAll(SCHEME), (match) => text.slice(match.index)).some((candidate) => {
		if (!URL.canParse(candidate)) return false;
		const { username, password } = new URL(candidate);
		return password !== "" || (username !== "" && username !== "%3Credacted%3E");
	});

/**
 * `value` with the credentials of every URL in it shown as a `Redacted` value
 * prints, for the terminal to show:
 * `npm:@acme=https://user:token@npm.acme.example/` ->
 * `npm:@acme=https://<redacted>@npm.acme.example/`.
 *
 * Read as text rather than parsed as a URL, so a URL inside a `--registry`
 * selector, or inside a value that is not a URL at all, is redacted too.
 * A URL's query and fragment are masked through the end of the value. A
 * value the URL parser would still find credentials in is shown as
 * `<redacted>` whole. Pass the value alone: in a sentence, everything from a
 * scheme to a later `@` reads as credentials.
 */
export const redactCredentials = (value: string): string => {
	// The URL parser drops every tab and newline before it reads a URL, takes
	// any run of `/` and `\` after a scheme, and keeps a space in the
	// credentials, so only what ends the authority ends the match.
	const text = value.replaceAll(/[\t\n\r]/g, "");
	const redacted = text.replaceAll(
		/([a-z][a-z\d+.-]*:[/\\]*)([^/\\?#]+)@/gi,
		(_match, start: string, userinfo: string) => `${start}${Redacted.make(userinfo)}@`,
	);
	if (holdsCredentials(redacted)) return String(Redacted.make(value));
	if (redacted.search(SCHEME) === -1) return redacted;
	return redacted.replace(/([?#]).*$/s, `$1${Redacted.make(value)}`);
};

/**
 * A path diagnostic can collapse HTTP's double slash to one slash or
 * backslash. Match those spellings without matching drive letters. A quote may
 * sit inside, as an apostrophe in a query does, so the match runs past it and
 * redacts too much rather than too little. Userinfo can contain spaces,
 * but a separate @scope or "@scope" after a URL starts a new value.
 */
const URL_IN_TEXT =
	/(?:[a-z][a-z\d+.-]*:\/\/|https?:|(?<![/\\])ftp:)(?:[^/\\?#\r\n]*(?<![\s"'`])@)?\S+/gi;

// A rejected spec still has its original boundaries here. Mask the whole
// URL, including spaces in userinfo and queries, before JSON quoting it.
export const redactSpecError = (error: InvalidSpecError): InvalidSpecError => {
	const spec = error.spec.replaceAll(/[\t\r\n]/g, "");
	const start = spec.search(URL_IN_TEXT);
	if (start === -1) return error;
	// The parser can echo only the part before @ as a project name. Once
	// detached from the rest of the URL it looks like an ordinary host.
	return new InvalidSpecError(
		spec.slice(0, start) + redactCredentials(spec.slice(start)),
		"use a package name from the registry instead of a URL",
	);
};

/** Punctuation and quotes that end a sentence, or bracket a URL, rather than being part of it. */
const TRAILING_PUNCTUATION = /(?<!<redacted)[.,;:!?)\]>"'`]+$/;

/**
 * `url` without what can carry a secret: its user name and password, its query
 * and its fragment, each shown as `<redacted>`. A URL with none of them is
 * returned as given, and one that cannot be parsed is `<redacted>` whole.
 */
export const redactUrl = (url: string): string => {
	if (!URL.canParse(url)) return String(Redacted.make(url));
	const parsed = new URL(url);
	const hidden = String(Redacted.make(url));
	const userinfo = parsed.username !== "" || parsed.password !== "";
	if (!userinfo && parsed.search === "" && parsed.hash === "") return url;
	return (
		`${parsed.protocol}//${userinfo ? `${hidden}@` : ""}${parsed.host}${parsed.pathname}` +
		(parsed.search === "" ? "" : `?${hidden}`) +
		(parsed.hash === "" ? "" : `#${hidden}`)
	);
};

/**
 * `text` with every URL in it passed through the same redaction as a URL on
 * its own: no user name, password, query or fragment survives. For a sentence,
 * such as an error message, where `redactCredentials` would read too much as
 * credentials.
 */
export const redactText = (text: string): string =>
	text.replaceAll(URL_IN_TEXT, (match) => {
		const trailing = TRAILING_PUNCTUATION.exec(match)?.[0] ?? "";
		const url = match.slice(0, match.length - trailing.length);
		// A rejected registry can have a malformed port or a single slash.
		// Keep the spelling the user needs to fix once its credentials are gone.
		if (/^(?:https?|ftp):[/\\]*<redacted>@[^@?#]+$/i.test(url)) return match;
		return `${redactUrl(url)}${trailing}`;
	});
