import * as Result from "effect/Result";

import type { PackageSpec } from "@packall/core";
import { InvalidSpecError } from "@packall/core";
import { isProjectName, normalizeName } from "./names.js";
import { parseRequirement } from "./requirement.js";
import { isVersion, parseSpecifier } from "./versions.js";

// The project's name, then whatever follows it.
const SPEC_RE = /^([^\s=<>!~;[@(]+)\s*(.*)$/;

/**
 * Parses a PyPI spec, written without a prefix: a PEP 508 requirement with a
 * project's name, its extras if any, and a PEP 440 specifier,
 * `requests[socks]>=2.31,<3`, or no specifier for the newest release.
 *
 * Every specifier reads as a range, written without spaces or parentheses,
 * `requests==2.32.3` among them, since PEP 440 lets one `==` admit several
 * versions. The extras are the spec's `features`, so the dependencies they ask
 * for are bundled. A direct reference, `name @ url`, fails, since no index
 * serves it, and so does an environment marker, which is not supported yet.
 * The name is kept in its PEP 503 normalized form, so `Requests==2.32.3` and
 * `requests==2.32.3` are one spec, and `raw` keeps it as typed.
 */
export const parseSpec = (raw: string): Result.Result<PackageSpec, InvalidSpecError> => {
	const input = raw.trim();
	if (input.length === 0) return Result.fail(new InvalidSpecError(raw, "spec is empty"));

	const [, name = ""] = SPEC_RE.exec(input) ?? [];
	if (name === "") return Result.fail(new InvalidSpecError(raw, "it names no project"));
	if (!isProjectName(name)) {
		return Result.fail(new InvalidSpecError(raw, `"${name}" is not a valid project name`));
	}
	const requirement = parseRequirement(input);
	if (requirement === undefined) {
		return Result.fail(new InvalidSpecError(raw, "not a PEP 508 requirement"));
	}
	const { url } = requirement;
	if (url !== undefined) {
		// What comes before the `@`, extras and all, as typed.
		const asked = input.slice(0, input.indexOf("@")).trim();
		return Result.fail(
			new InvalidSpecError(
				raw,
				isVersion(url)
					? `"@" is not a version pin for PyPI; write ${asked}==${url}`
					: url.includes(":")
						? "a direct reference, which no index serves; download the file itself"
						: `"@" is not a version pin for PyPI; write ${asked} for the newest release, or ${asked}== and a version`,
			),
		);
	}
	if (requirement.marker !== undefined) {
		return Result.fail(
			new InvalidSpecError(
				raw,
				"an environment marker on a spec is not supported for PyPI yet",
			),
		);
	}
	const { specifier, extras } = requirement;
	const clauses = parseSpecifier(specifier);
	if (clauses === undefined) {
		return Result.fail(
			new InvalidSpecError(raw, `"${specifier}" is not a PEP 440 version specifier`),
		);
	}

	return Result.succeed({
		name: normalizeName(name),
		selector:
			specifier === "" ? { _tag: "Tag", tag: "latest" } : { _tag: "Range", range: specifier },
		...(extras.length === 0 ? {} : { features: extras }),
		raw,
	});
};
