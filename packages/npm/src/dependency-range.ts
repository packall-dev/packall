import semver from "semver";

import type { Selector } from "@packall/core";

export type DependencyTarget =
	/** A normal registry dependency. `name` may differ from the key under an alias. */
	| {
			readonly _tag: "Registry";
			readonly name: string;
			readonly selector: Selector;
			/** Set when the edge is an `npm:` alias, e.g. `"lodash4": "npm:lodash@^4"`. */
			readonly aliasOf?: string | undefined;
	  }
	/** Something we cannot fetch from a registry. */
	| {
			readonly _tag: "Unsupported";
			readonly name: string;
			readonly raw: string;
			readonly reason: string;
	  };

const UNSUPPORTED_PROTOCOLS: ReadonlyArray<readonly [string, string]> = [
	["file:", "local file path"],
	["link:", "local link"],
	["workspace:", "workspace protocol"],
	["portal:", "portal protocol"],
	["patch:", "patch protocol"],
	["git:", "git dependency"],
	["git+", "git dependency"],
	["github:", "GitHub shorthand"],
	["gitlab:", "GitLab shorthand"],
	["bitbucket:", "Bitbucket shorthand"],
	["http:", "remote tarball URL"],
	["https:", "remote tarball URL"],
];

/** An empty range, `*` and `latest` all mean "any published version", as they do to npm. */
export const parseDependencyTarget = (name: string, raw: string): DependencyTarget => {
	const text = raw.trim();

	if (text.length === 0 || text === "*" || text === "x" || text === "latest") {
		return { _tag: "Registry", name, selector: { _tag: "Range", range: "*" } };
	}

	if (text.startsWith("npm:")) {
		return parseAlias(name, text);
	}

	for (const [prefix, reason] of UNSUPPORTED_PROTOCOLS) {
		if (text.startsWith(prefix)) {
			return { _tag: "Unsupported", name, raw: text, reason };
		}
	}

	// Bare `owner/repo` is GitHub shorthand. No valid range has that shape.
	if (semver.validRange(text, { loose: true }) === null && /^[\w.-]+\/[\w.-]+/.test(text)) {
		return { _tag: "Unsupported", name, raw: text, reason: "git shorthand" };
	}

	const exact = semver.valid(text, { loose: true });
	if (exact !== null) {
		return { _tag: "Registry", name, selector: { _tag: "Exact", version: exact } };
	}

	if (semver.validRange(text, { loose: true }) !== null) {
		return { _tag: "Registry", name, selector: { _tag: "Range", range: text } };
	}

	// What is left is most plausibly a dist-tag published by a private registry, such as
	// `"@acme/sdk": "stable"`.
	if (/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(text)) {
		return { _tag: "Registry", name, selector: { _tag: "Tag", tag: text } };
	}

	return { _tag: "Unsupported", name, raw: text, reason: "unrecognised version specifier" };
};

/**
 * Parses `npm:<name>[@<range>]`. A scoped name starts with `@`, so the `@` that separates the range
 * is never at index 0.
 */
const parseAlias = (key: string, text: string): DependencyTarget => {
	const body = text.slice("npm:".length);
	if (body.length === 0) {
		return { _tag: "Unsupported", name: key, raw: text, reason: "empty npm: alias" };
	}

	const at = body.lastIndexOf("@");
	const target = at > 0 ? body.slice(0, at) : body;
	const rangeText = at > 0 ? body.slice(at + 1) : "";

	if (target.length === 0) {
		return { _tag: "Unsupported", name: key, raw: text, reason: "empty npm: alias target" };
	}

	const inner = parseDependencyTarget(target, rangeText);
	if (inner._tag === "Unsupported") {
		return { ...inner, name: key, raw: text };
	}
	return { _tag: "Registry", name: target, selector: inner.selector, aliasOf: key };
};
