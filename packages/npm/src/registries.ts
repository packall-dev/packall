import * as Arr from "effect/Array";
import * as Result from "effect/Result";

import { defaultRegistry, normalizeRegistry, scopedRegistry, scopeOf } from "./npmrc/registry.js";
import type { NpmrcConfig } from "./npmrc/types.js";

/** One registry named for a run, and the packages it is asked for. */
export type RegistryEntry =
	/** Replaces the default registry, and leaves `.npmrc`'s scopes in force. */
	| { readonly _tag: "Default"; readonly url: string }
	/** Asked first for the packages of one scope, written with its `@`. */
	| { readonly _tag: "Scope"; readonly scope: string; readonly url: string }
	/** Asked for every package no scope entry claims, in place of anything in `.npmrc`. */
	| { readonly _tag: "CatchAll"; readonly url: string };

/**
 * The names that make an entry a catch-all. `*` needs quoting in a shell that
 * expands it, and `all` never does.
 */
const CATCH_ALL_NAMES: ReadonlySet<string> = new Set(["*", "all"]);

const urlOf = (text: string): Result.Result<string, string> => {
	const trimmed = text.trim();
	const protocol = URL.canParse(trimmed) ? new URL(trimmed).protocol : undefined;

	return protocol === "http:" || protocol === "https:"
		? Result.succeed(normalizeRegistry(trimmed))
		: Result.fail(`${JSON.stringify(trimmed)} is not an http or https URL`);
};

/**
 * Reads one registry entry: a URL, `@scope=<url>`, or `*=<url>`, which may
 * also be written `all=<url>`.
 *
 * Fails with the reason, which names the part that is wrong.
 */
export const parseRegistryEntry = (text: string): Result.Result<RegistryEntry, string> => {
	const equals = text.indexOf("=");
	const target = equals === -1 ? "" : text.slice(0, equals).trim();
	const rest = text.slice(equals + 1);

	if (CATCH_ALL_NAMES.has(target)) {
		return Result.map(urlOf(rest), (url): RegistryEntry => ({ _tag: "CatchAll", url }));
	}
	if (target.startsWith("@")) {
		return target.length === 1 || target.includes("/")
			? Result.fail(`${JSON.stringify(target)} is not a scope: write it as @scope`)
			: Result.map(urlOf(rest), (url): RegistryEntry => ({
					_tag: "Scope",
					scope: target,
					url,
				}));
	}
	// A URL may hold an `=` of its own, in a query string.
	return Result.map(urlOf(text), (url): RegistryEntry => ({ _tag: "Default", url }));
};

/** An entry as `parseRegistryEntry` reads it back. */
export const formatRegistryEntry = (entry: RegistryEntry): string => {
	switch (entry._tag) {
		case "Default":
			return entry.url;
		case "Scope":
			return `${entry.scope}=${entry.url}`;
		case "CatchAll":
			return `*=${entry.url}`;
	}
};

const urlsOf = (
	entries: ReadonlyArray<RegistryEntry>,
	keep: (entry: RegistryEntry) => boolean,
): ReadonlyArray<string> => entries.flatMap((entry) => (keep(entry) ? entry.url : []));

/**
 * The registries to ask for a package, in order:
 *
 * 1. The entries for the package's scope, as given.
 * 2. The catch-all entries, as given. When there are none, `.npmrc`'s line for
 *    the scope and then the default registry: the `Default` entries as given,
 *    or `.npmrc`'s own.
 *
 * A registry appears once, at its first position.
 */
export const registryCandidates = (
	entries: ReadonlyArray<RegistryEntry>,
	npmrc: NpmrcConfig,
	packageName: string,
): Arr.NonEmptyReadonlyArray<string> => {
	const scope = scopeOf(packageName);
	const scoped = urlsOf(entries, (entry) => entry._tag === "Scope" && entry.scope === scope);
	const catchAll = urlsOf(entries, (entry) => entry._tag === "CatchAll");
	const defaults = urlsOf(entries, (entry) => entry._tag === "Default");
	const configured = scopedRegistry(npmrc, packageName);

	const rest = Arr.isReadonlyArrayNonEmpty(catchAll)
		? catchAll
		: Arr.appendAll(
				configured === undefined ? [] : [configured],
				Arr.isReadonlyArrayNonEmpty(defaults) ? defaults : Arr.of(defaultRegistry(npmrc)),
			);

	return Arr.dedupe(Arr.appendAll(scoped, rest));
};

/** What two entries share when one can stand behind the other. */
const rankOf = (entry: RegistryEntry): string =>
	entry._tag === "Scope" ? `${entry._tag} ${entry.scope}` : entry._tag;

/** An entry that can never be asked, and the entry that keeps it from being. */
export type UnaskedEntry = {
	readonly entry: RegistryEntry;
	/**
	 * A catch-all when `entry` is a `Default`, which a catch-all replaces.
	 * Otherwise the entry ahead of it for the same packages.
	 */
	readonly behind: RegistryEntry;
};

/**
 * The entries that were given and can never be asked.
 *
 * Without `fallback` that is an entry behind another for the same packages,
 * since only the first is asked. With or without it, a `Default` entry is
 * never asked once there is a catch-all, which replaces the default registry.
 */
export const unaskedEntries = (
	entries: ReadonlyArray<RegistryEntry>,
	fallback: boolean,
): ReadonlyArray<UnaskedEntry> => {
	const catchAll = entries.find((entry) => entry._tag === "CatchAll");
	const first = new Map<string, RegistryEntry>();
	const unasked: Array<UnaskedEntry> = [];

	for (const entry of entries) {
		if (entry._tag === "Default" && catchAll !== undefined) {
			unasked.push({ entry, behind: catchAll });
			continue;
		}

		const ahead = first.get(rankOf(entry));
		if (ahead === undefined) first.set(rankOf(entry), entry);
		else if (!fallback && ahead.url !== entry.url) unasked.push({ entry, behind: ahead });
	}

	return unasked;
};
