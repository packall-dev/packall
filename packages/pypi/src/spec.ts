import * as Result from "effect/Result";

import type { PackageSpec, Selector } from "@packall/core";
import { InvalidSpecError } from "@packall/core";
import { isProjectName, normalizeName } from "./names.js";
import { normalizeVersion, parseSpecifier } from "./versions.js";

// The project's name, then whatever follows it.
const SPEC_RE = /^([^\s=<>!~;[@(]+)\s*(.*)$/;

// What PEP 508 can hold besides a specifier: extras, a direct reference, or a marker.
const NOT_YET_RE = /^[[@]|;/;

// One `==` naming a single version, which is an exact pin.
const PIN_RE = /^==\s*([^\s,*=]+)\s*,?\s*$/;

const selectorOf = (specifier: string): Selector => {
	if (specifier === "") return { _tag: "Tag", tag: "latest" };
	const [, pinned] = PIN_RE.exec(specifier) ?? [];
	if (pinned !== undefined) return { _tag: "Exact", version: normalizeVersion(pinned) };
	return { _tag: "Range", range: specifier.replace(/\s+/g, "").replace(/,+$/, "") };
};

/**
 * Parses a PyPI spec, written without a prefix: a project's name, then a PEP 440
 * specifier, `requests>=2.31,<3`, or nothing for the newest release.
 *
 * One `==` naming a single version, `requests==2.32.3`, is an exact pin, whose
 * version is kept in normal form. Extras, markers and direct references fail
 * with a reason that says they are not supported yet. The name is kept in its
 * PEP 503 normalized form, so `Requests==2.32.3` and `requests==2.32.3` are one
 * spec, and `raw` keeps it as typed.
 */
export const parseSpec = (raw: string): Result.Result<PackageSpec, InvalidSpecError> => {
	const input = raw.trim();
	if (input.length === 0) return Result.fail(new InvalidSpecError(raw, "spec is empty"));

	const [, name = "", specifier = ""] = SPEC_RE.exec(input) ?? [];
	if (NOT_YET_RE.test(specifier) || name.length === 0) {
		return Result.fail(
			new InvalidSpecError(
				raw,
				"extras, markers and direct references are not supported for PyPI yet",
			),
		);
	}
	if (!isProjectName(name)) {
		return Result.fail(new InvalidSpecError(raw, `"${name}" is not a valid project name`));
	}
	const clauses = parseSpecifier(specifier);
	// A set of commas alone reads as empty, which only a bare name means here.
	if (clauses === undefined || (clauses.length === 0 && specifier !== "")) {
		return Result.fail(
			new InvalidSpecError(raw, `"${specifier}" is not a PEP 440 version specifier`),
		);
	}

	return Result.succeed({ name: normalizeName(name), selector: selectorOf(specifier), raw });
};
