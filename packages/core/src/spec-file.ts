import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";

import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { parseSpecs } from "./ecosystem/ecosystems.js";
import type { InvalidSpecError } from "./errors.js";
import { InvalidInputFileError } from "./errors.js";
import { describeError, readInputContent } from "./input-file.js";
import type { PackageSpec } from "./spec.js";

/**
 * Reads a spec file: one spec per line, with `#` and `//` comments.
 *
 * Each line is a spec as it would be typed, so `ecosystems` routes a line's
 * prefix and gives a line without one its ecosystem.
 */
export const readSpecFile = (
	filePath: string,
	ecosystems: Ecosystems,
): Effect.Effect<ReadonlyArray<PackageSpec>, InvalidInputFileError, FileSystem.FileSystem> =>
	readInputContent(filePath).pipe(
		Effect.flatMap((content) =>
			Effect.try({
				try: () => parseSpecFile(filePath, content, ecosystems),
				catch: (error) =>
					error instanceof InvalidInputFileError
						? error
						: new InvalidInputFileError(filePath, describeError(error), {
								cause: error,
							}),
			}),
		),
	);

/**
 * Parses spec-file content that has already been read.
 *
 * Throws an `InvalidInputFileError` that names every line that is not a spec,
 * or says that the file holds none.
 */
export const parseSpecFile = (
	filePath: string,
	content: string,
	ecosystems: Ecosystems,
): ReadonlyArray<PackageSpec> => {
	if (content.trim().length === 0) {
		throw new InvalidInputFileError(filePath, "file is empty");
	}

	const rawLines = content.split(/\r?\n/);
	const lines = rawLines.flatMap((line) => {
		const withoutComment = stripComment(line).trim();
		return withoutComment.length === 0 ? [] : withoutComment;
	});

	if (lines.length === 0) {
		throw new InvalidInputFileError(
			filePath,
			"no package specs found (only blank lines and comments)",
		);
	}

	const { specs, errors } = parseSpecs(lines, ecosystems);
	if (errors.length > 0) {
		throw new InvalidInputFileError(filePath, formatSpecErrors(errors, rawLines));
	}

	return specs;
};

/**
 * Strips `#` and `//` comments.
 *
 * `//` only counts when it is not part of a URL, so a future line containing
 * `https://…` does not get silently truncated.
 */
const stripComment = (line: string): string => {
	const hash = line.indexOf("#");
	const result = hash === -1 ? line : line.slice(0, hash);
	const slashes = result.indexOf("//");
	if (slashes === 0) return "";
	if (slashes > 0 && result[slashes - 1] !== ":") return result.slice(0, slashes);
	return result;
};

const formatSpecErrors = (
	errors: ReadonlyArray<InvalidSpecError>,
	rawLines: ReadonlyArray<string>,
): string => {
	const details = errors.map((error) => {
		const index = rawLines.findIndex((line) => stripComment(line).trim() === error.spec);
		const where = index === -1 ? "" : ` (line ${index + 1})`;
		// A URL can contain spaces, and the reason can repeat just its user
		// name. Omit both while the original line boundary is still known.
		if (/(?:https?:|ftp:|[a-z][a-z\d+.-]*:\/\/)/i.test(error.spec.replaceAll(/[\t\r]/g, ""))) {
			return `    <redacted>${where}: use a package name from the registry instead of a URL`;
		}
		return `    ${error.spec}${where}: ${error.reason}`;
	});
	return `${errors.length} invalid spec(s):\n${details.join("\n")}`;
};
