import * as Duration from "effect/Duration";
import * as Redacted from "effect/Redacted";

import { formatBytes, InvalidSpecError } from "@packall/core";

/** `1536` -> `"1.5 KB"`. Decimal units, because that is what registries report. */
export const bytes = formatBytes;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * `93000` -> `"1m 33s"`.
 *
 * `Duration.format` does the decomposition — there is no reason to
 * reimplement "how many minutes are in 93 seconds" — but it renders *every*
 * non-zero part it finds, so 3,700,000 ms comes out as `1h 1m 40s`. Two units
 * is as much as a progress line can spend on a number nobody is reading
 * precisely, and the seconds place on an hour-long run is noise that changes
 * every frame. So the value is quantised first and formatted after.
 *
 * Sub-second values keep their own branch: `Duration.format` renders zero as
 * `"0"`, and `Done in 0` reads like a bug.
 */
export const duration = (ms: number): string => {
	if (!Number.isFinite(ms) || ms < 0) return "?";
	if (ms < SECOND) return `${Math.round(ms)}ms`;
	return Duration.format(Duration.millis(quantize(ms)));
};

/** Rounds to whole seconds, then drops everything below the second-largest unit. */
const quantize = (ms: number): number => {
	const rounded = Math.round(ms / SECOND) * SECOND;
	const unit = rounded >= DAY ? HOUR : rounded >= HOUR ? MINUTE : SECOND;
	return Math.floor(rounded / unit) * unit;
};

/**
 * `4200` -> `"4s"`.
 *
 * Whole seconds, unlike `duration`, because this is for a counter that is
 * redrawn ten times a second: rounding to the nearest millisecond would make
 * every frame differ, and a number that never stops changing is harder to read
 * than one that ticks once a second.
 */
export const seconds = (ms: number): string =>
	`${Number.isFinite(ms) ? Math.max(0, Math.floor(ms / SECOND)) : 0}s`;

export const pluralize = (count: number, singular: string, plural = `${singular}s`): string =>
	`${count} ${count === 1 ? singular : plural}`;

/**
 * A fixed-width progress bar.
 *
 * Uses block-drawing characters, which every terminal that reports itself as a
 * TTY has handled for a decade.
 */
export const bar = (fraction: number, width = 24): string => {
	const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
	const filled = Math.round(clamped * width);
	return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
};

/**
 * Truncates to `width`, keeping the end of the string.
 *
 * Package names are most distinctive at the tail (`@babel/plugin-transform-…`
 * tells you nothing; `…-modules-commonjs` tells you everything), so the head is
 * what gets dropped.
 */
export const truncateStart = (value: string, width: number): string => {
	if (width <= 1) return value.slice(-width);
	return value.length <= width ? value : `…${value.slice(-(width - 1))}`;
};

/** Pads or truncates to exactly `width`, for stable single-line redraws. */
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
