import * as Result from "effect/Result";

import type { PackageSpec } from "@packall/core";
import { InvalidSpecError } from "@packall/core";
import { isProjectName, normalizeName } from "./names.js";

// `name==version`, with spaces allowed around the operator. The version is
// anything PEP 440 could spell: letters, digits, `.`, `!`, `+`, `_` and `-`.
const PIN_RE = /^([^\s=<>!~;[@]+)\s*==\s*([a-z0-9.!+_-]+)$/i;

/**
 * Parses a PyPI spec, written without a prefix.
 *
 * Only an exact pin, `requests==2.32.3`, is read. Every other PEP 508 form
 * fails with a reason that says it is not supported yet. The name is kept in
 * its PEP 503 normalized form, so `Requests==2.32.3` and `requests==2.32.3`
 * are one spec, and `raw` keeps it as typed.
 */
export const parseSpec = (raw: string): Result.Result<PackageSpec, InvalidSpecError> => {
	const input = raw.trim();
	if (input.length === 0) return Result.fail(new InvalidSpecError(raw, "spec is empty"));

	const [, name = "", version = ""] = PIN_RE.exec(input) ?? [];
	if (name.length === 0) {
		return Result.fail(
			new InvalidSpecError(
				raw,
				"only an exact pin such as requests==2.32.3 is supported for PyPI yet",
			),
		);
	}
	if (!isProjectName(name)) {
		return Result.fail(new InvalidSpecError(raw, `"${name}" is not a valid project name`));
	}

	return Result.succeed({ name: normalizeName(name), selector: { _tag: "Exact", version }, raw });
};
