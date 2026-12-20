import * as Option from "effect/Option";

import type { InputFileOptions, InputFileResult, PackageSpec } from "@packall/core";
import { InputFileKind, InvalidInputFileError, UnrecognizedInputFileError } from "@packall/core";
import { parseDependencyTarget } from "./dependency-range.js";
import type { NpmEdgeMetadata } from "./enums/edge-kind.js";
import { DirectOnlyKind } from "./enums/edge-kind.js";
import type { LockfileFormat } from "./enums/lockfile-format.js";
import { detectLockfile } from "./lockfile/detect.js";
import { describeError } from "./lockfile/json.js";
import { parseLockfile } from "./lockfile/parse.js";
import type { PackageJson } from "./schemas/package-json.js";
import { decodePackageJson } from "./schemas/package-json.js";

export type NpmInputFileOptions = InputFileOptions & {
	/**
	 * Include `devDependencies`.
	 *
	 * On by default in the CLI: if you are pointing this tool at a package.json,
	 * you are almost certainly trying to make that project installable behind
	 * the firewall, and a project without its dev tooling does not build.
	 * `--prod` turns it off.
	 */
	readonly includeDev: boolean;
};

/**
 * Parses the content of an input file: a package.json or a lockfile.
 *
 * Throws `UnrecognizedInputFileError` for content that is neither. Throws
 * `InvalidInputFileError` for an empty file, for JSON that does not parse, for
 * a yarn lockfile or a binary `bun.lockb`, and for a file with nothing to
 * bundle. Throws `LockfileError` for a lockfile that cannot be parsed.
 */
export const parseInputFile = (
	filePath: string,
	content: string,
	options: NpmInputFileOptions,
): InputFileResult<NpmEdgeMetadata> => {
	const trimmed = content.trim();
	if (trimmed.length === 0) {
		throw new InvalidInputFileError(filePath, "file is empty");
	}

	// Checked first: a package-lock.json is also a JSON object whose top level
	// looks a lot like a package.json, and reading one as the other would produce
	// a bundle with none of the pinning that was asked for.
	const detected = detectLockfile(trimmed);
	if (detected._tag === "Unsupported") {
		throw new InvalidInputFileError(filePath, `${detected.label} — ${detected.hint}`);
	}
	if (detected._tag === "Supported") {
		return fromLockfile(filePath, content, detected.format, options);
	}

	if (!looksLikeJson(trimmed)) throw new UnrecognizedInputFileError(filePath);

	return fromPackageJson(filePath, trimmed, options);
};

const looksLikeJson = (trimmed: string): boolean => trimmed.startsWith("{");

/* -------------------------------------------------------------------------- */
/* Lockfile                                                                   */
/* -------------------------------------------------------------------------- */

const fromLockfile = (
	filePath: string,
	content: string,
	format: LockfileFormat,
	options: NpmInputFileOptions,
): InputFileResult<NpmEdgeMetadata> => {
	const lockfile = parseLockfile(filePath, content, format, { importer: options.importer });

	// The same devDependency rule as a package.json, applied to the pinned roots
	// so that `specs` shows exactly what the run will bundle.
	const roots = lockfile.roots.filter(
		(root) => options.includeDev || root.metadata.kind !== DirectOnlyKind.Dev,
	);

	return {
		kind: InputFileKind.Lockfile,
		specs: roots.map((root) => ({
			name: root.name,
			selector: { _tag: "Exact", version: root.version },
			raw: `${root.name}@${root.version}`,
		})),
		warnings: lockfile.warnings,
		lockfile,
	};
};

/* -------------------------------------------------------------------------- */
/* package.json                                                               */
/* -------------------------------------------------------------------------- */

const fromPackageJson = (
	filePath: string,
	content: string,
	options: NpmInputFileOptions,
): InputFileResult<NpmEdgeMetadata> => {
	const parsed = parsePackageJson(filePath, content);

	const specs: Array<PackageSpec> = [];
	const warnings: Array<string> = [];
	const required: Array<string> = [];
	const seen = new Set<string>();

	const collect = (
		entries: Record<string, string> | undefined,
		label: string,
		skip?: (name: string) => boolean,
	): void => {
		if (entries === undefined) return;
		for (const [name, raw] of Object.entries(entries)) {
			if (skip?.(name)) continue;
			const target = parseDependencyTarget(name, raw);
			if (target._tag === "Unsupported") {
				warnings.push(
					`${label}: skipped ${name}@${target.raw} (${target.reason}) — not fetchable from a registry`,
				);
				continue;
			}
			// `target.name` rather than the key, so an `npm:` alias is recorded under
			// the name a lockfile would actually pin it as.
			if (label === "dependencies" || label === "devDependencies") required.push(target.name);
			const key = `${target.name}|${JSON.stringify(target.selector)}`;
			if (seen.has(key)) continue;
			seen.add(key);
			specs.push({
				name: target.name,
				selector: target.selector,
				raw: `${target.name}@${raw}`,
			});
		}
	};

	// npm applies optional overrides by install name, before resolving aliases.
	const optional = parsed.optionalDependencies ?? {};
	collect(parsed.dependencies, "dependencies", (name) => Object.hasOwn(optional, name));
	collect(parsed.optionalDependencies, "optionalDependencies");
	if (options.includeDev) {
		collect(parsed.devDependencies, "devDependencies");
	}
	const meta = parsed.peerDependenciesMeta ?? {};
	collect(parsed.peerDependencies, "peerDependencies", (name) => meta[name]?.optional === true);

	if (specs.length === 0) {
		throw new InvalidInputFileError(
			filePath,
			options.includeDev
				? "package.json declares no dependencies to bundle"
				: "package.json declares no non-dev dependencies to bundle (drop --prod to include devDependencies)",
		);
	}

	return { kind: InputFileKind.Manifest, specs, warnings, required };
};

/**
 * Reads a package.json, or gives up on its contents rather than on the run.
 *
 * Invalid JSON is an error worth raising — somebody pointed `--file` at a
 * broken file. A well-formed JSON document this schema cannot recognise is
 * not: it decodes to no blocks, and the caller reports "declares no
 * dependencies to bundle", which is both true and more useful.
 */
const parsePackageJson = (filePath: string, content: string): PackageJson => {
	let parsed: unknown;
	try {
		parsed = JSON.parse(content);
	} catch (error) {
		throw new InvalidInputFileError(filePath, `not valid JSON — ${describeError(error)}`, {
			cause: error,
		});
	}

	return Option.getOrElse(decodePackageJson(parsed), (): PackageJson => ({}));
};
