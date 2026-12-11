import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseToml } from "smol-toml";

import type { BuildRequirements } from "@packall/core";
import type { ZipEntry } from "./zip.js";
import { NO_SUCH_ENTRY } from "./zip.js";

/**
 * What pip installs to build a project that declares no build system, in a
 * `pyproject.toml` or without one: setuptools, for its legacy backend.
 */
const SETUPTOOLS_FALLBACK: BuildRequirements = {
	_tag: "Read",
	requirements: ["setuptools>=40.8.0"],
};

const BuildSystemSchema = Schema.Struct({
	"build-system": Schema.optional(
		Schema.Struct({ requires: Schema.optional(Schema.Array(Schema.String)) }),
	),
});

const decodeBuildSystem = Schema.decodeUnknownOption(BuildSystemSchema);

const unknown = (reason: string): BuildRequirements => ({ _tag: "Unknown", reason });

/**
 * What building an sdist needs, from the `pyproject.toml` found at its top:
 * its `[build-system].requires`, as PEP 518 has pip read them. An sdist with
 * no `pyproject.toml`, or one with no `[build-system]` table, needs what pip
 * builds it with then. A table without `requires`, which pip refuses, or a
 * file that does not read, leaves them unknown, saying why.
 */
export const buildRequirementsOf = (pyproject: ZipEntry): BuildRequirements => {
	if (pyproject._tag === "Unreadable") {
		return pyproject.reason === NO_SUCH_ENTRY
			? SETUPTOOLS_FALLBACK
			: unknown(`its pyproject.toml could not be read: ${pyproject.reason}`);
	}
	let document: unknown;
	try {
		document = parseToml(new TextDecoder().decode(pyproject.bytes));
	} catch {
		return unknown("its pyproject.toml is not valid TOML");
	}
	const decoded = decodeBuildSystem(document);
	if (Option.isNone(decoded)) {
		return unknown("its pyproject.toml's [build-system].requires is not a list of strings");
	}
	const buildSystem = decoded.value["build-system"];
	if (buildSystem === undefined) return SETUPTOOLS_FALLBACK;
	return buildSystem.requires === undefined
		? unknown("its pyproject.toml's [build-system] table has no requires, which pip refuses")
		: { _tag: "Read", requirements: buildSystem.requires };
};
