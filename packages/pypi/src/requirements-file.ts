import type { InputFileOptions } from "@packall/core";
import { InvalidInputFileError, UnrecognizedInputFileError } from "@packall/core";
import type { Requirement } from "./requirement.js";
import { parseRequirement } from "./requirement.js";
import { parseSpecifier } from "./versions.js";

export type RequirementLine = {
	readonly requirement: Requirement;
	/** The requirement as written, without the options after it. */
	readonly raw: string;
	/** Each `--hash` the line lists, as written: `sha256:…`. */
	readonly hashes: ReadonlyArray<string>;
};

export type RequirementsFile = {
	/** The requirements of the file and of each file `-r` includes. */
	readonly requirements: ReadonlyArray<RequirementLine>;
	/** The requirements of each file `-c` includes, and of the files those include. */
	readonly constraints: ReadonlyArray<RequirementLine>;
	/** Entries read and not followed, each naming its file and line. */
	readonly warnings: ReadonlyArray<string>;
};

/** One line after its continuations are joined and its comment is cut, with where it starts. */
type Line = { readonly file: string; readonly number: number; readonly text: string };

// pip's rule: `#` starts a comment at the start of a line or after
// whitespace, so `pkg @ https://host/pkg.whl#sha256=…` keeps its fragment.
const COMMENT_RE = /(?:^|\s+)#.*$/;

const linesOf = (file: string, content: string): ReadonlyArray<Line> => {
	const lines: Array<Line> = [];
	let pending = "";
	let start = 1;
	for (const [index, raw] of content.split(/\r?\n/).entries()) {
		if (pending === "") start = index + 1;
		// A comment line is never continued, even when it ends in `\`.
		if (raw.endsWith("\\") && !/^\s*#/.test(raw)) {
			pending += raw.slice(0, -1);
			continue;
		}
		const text = `${pending}${raw}`.replace(COMMENT_RE, "").trim();
		pending = "";
		if (text !== "") lines.push({ file, number: start, text });
	}
	const last = pending.replace(COMMENT_RE, "").trim();
	if (last !== "") lines.push({ file, number: start, text: last });
	return lines;
};

const unquoted = (value: string): string => value.replace(/^(["'])(.*)\1$/, "$2");

/** An option line split into its option and its value: `-r base.txt`, `--index-url=https://…`. */
const optionOf = (text: string): { readonly option: string; readonly value: string } => {
	if (!text.startsWith("--")) {
		return { option: text.slice(0, 2), value: unquoted(text.slice(2).replace(/^=?\s*/, "")) };
	}
	const [, option = text, value = ""] = /^(--[^=\s]+)(?:=|\s+)?(.*)$/.exec(text) ?? [];
	return { option, value: unquoted(value.trim()) };
};

/** `text` with the user and password of each URL in it masked, for a warning the terminal prints. */
export const withoutCredentials = (text: string): string =>
	// A URL parser takes any run of `/` and `\`, or none, after a scheme.
	text.replaceAll(/(\b[a-z][a-z0-9+.-]*:[\\/]*)[^/]*@/gi, "$1<redacted>@");

const INCLUDES = new Set(["-r", "--requirement"]);
const CONSTRAINTS = new Set(["-c", "--constraint"]);
const EDITABLE = new Set(["-e", "--editable"]);
const INDEXES = new Set([
	"-i",
	"--index-url",
	"--extra-index-url",
	"-f",
	"--find-links",
	"--no-index",
]);
// Options that change nothing a bundle holds.
const QUIET = new Set(["--require-hashes", "--pre", "--prefer-binary"]);

const QUOTED_OPTION_ASSIGN_RE = /^(?:-[A-Za-z]|--[A-Za-z][\w-]*)=(?:"[^"\r\n]+"|'[^'\r\n]+')$/;

/**
 * Whether every logical line of `content` is a single-line quoted requirements
 * option assignment (such as `-r="base.txt"` or `--constraint="pins.txt"`)
 * with at least one include option — the only way a requirements file can also
 * parse as valid TOML.
 */
export const isOptionOnlyRequirements = (content: string): boolean => {
	const lines = linesOf("", content);
	if (lines.length === 0) return false;
	let hasInclude = false;
	for (const line of lines) {
		if (!QUOTED_OPTION_ASSIGN_RE.test(line.text)) return false;
		const { option, value } = optionOf(line.text);
		if (INCLUDES.has(option) || CONSTRAINTS.has(option)) {
			if (value === "") return false;
			hasInclude = true;
		}
	}
	return hasInclude;
};

/**
 * The files a requirements file includes with `-r` or `-c`, as written. A URL
 * is not a file to read, and is left out.
 */
export const includedPaths = (content: string): ReadonlyArray<string> =>
	linesOf("", content).flatMap(({ text }) => {
		if (!text.startsWith("-")) return [];
		const { option, value } = optionOf(text);
		const includes = INCLUDES.has(option) || CONSTRAINTS.has(option);
		return includes && value !== "" && !URL_START_RE.test(value) ? value : [];
	});

// Where a requirement's own options start: whitespace, then a dash and a letter.
const LINE_OPTIONS_RE = /\s+--?[A-Za-z]/;
const HASH_RE = /--hash(?:=|\s+)(\S+)/g;
const LINE_OPTION_RE = /(?:^|\s)(--?[A-Za-z][\w-]*)/g;
const HASH_DIGEST_RE = /^(?:sha256:[0-9a-f]{64}|sha384:[0-9a-f]{96}|sha512:[0-9a-f]{128})$/i;
const URL_START_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const ARCHIVE_RE = /\.(?:whl|zip|tar\.gz|tar\.bz2|tgz)$/i;

/** Whether a line names a file on disk or a URL, not a project. */
const isPathOrUrl = (text: string): boolean =>
	/^[.~/\\]/.test(text) ||
	/^[A-Za-z]:[\\/]/.test(text) ||
	URL_START_RE.test(text) ||
	(ARCHIVE_RE.test(text) && !text.includes("@"));

type Read =
	| {
			readonly _tag: "Requirement";
			readonly line: RequirementLine;
			readonly warnings: ReadonlyArray<string>;
	  }
	| { readonly _tag: "Warning"; readonly warning: string }
	| { readonly _tag: "Include"; readonly path: string; readonly constraints: boolean }
	| { readonly _tag: "Skip" }
	| { readonly _tag: "Unreadable" };

// `name@1.0` with no URL after the `@`, or `@scope/name`.
const FOREIGN_SPEC_RE = /^(?:@|[^\s@:]+@[^\s:]*(?:\s|$))/;

const where = (line: Line): string => `${line.file}:${line.number}`;

const readOption = (line: Line): Read => {
	const { option, value } = optionOf(line.text);
	if (INCLUDES.has(option) || CONSTRAINTS.has(option)) {
		return value === ""
			? { _tag: "Unreadable" }
			: { _tag: "Include", path: value, constraints: CONSTRAINTS.has(option) };
	}
	if (EDITABLE.has(option)) {
		return {
			_tag: "Warning",
			warning: `${where(line)}: ${option} ${withoutCredentials(value)} is an editable install, which no index serves — not bundled`,
		};
	}
	if (INDEXES.has(option)) {
		return {
			_tag: "Warning",
			warning: `${where(line)}: ${option} is not followed — --registry names the index`,
		};
	}
	if (QUIET.has(option)) return { _tag: "Skip" };
	return { _tag: "Warning", warning: `${where(line)}: ${option} is not read` };
};

const readRequirement = (line: Line): Read => {
	const optionsAt = line.text.search(LINE_OPTIONS_RE);
	const raw = (optionsAt === -1 ? line.text : line.text.slice(0, optionsAt)).trim();
	const options = optionsAt === -1 ? "" : line.text.slice(optionsAt);
	if (isPathOrUrl(raw)) {
		return {
			_tag: "Warning",
			warning: `${where(line)}: ${withoutCredentials(raw)} is a path or a URL, which no index serves — not bundled`,
		};
	}
	const requirement = parseRequirement(raw);
	if (requirement === undefined || parseSpecifier(requirement.specifier) === undefined) {
		return { _tag: "Unreadable" };
	}
	if (requirement.url !== undefined) {
		return requirement.url.includes(":")
			? {
					_tag: "Warning",
					warning: `${where(line)}: ${withoutCredentials(raw)} is a direct reference, which no index serves — not bundled`,
				}
			: { _tag: "Unreadable" };
	}
	const hashes = [...options.matchAll(HASH_RE)].map(([, hash = ""]) => hash);
	const malformed = hashes.find((hash) => !HASH_DIGEST_RE.test(hash));
	if (malformed !== undefined) {
		throw new InvalidInputFileError(
			line.file,
			`${where(line)}: --hash ${malformed} is not a sha256, sha384 or sha512 digest in hex`,
		);
	}
	const unread = [...options.matchAll(LINE_OPTION_RE)].flatMap(([, option = ""]) =>
		option === "--hash" ? [] : `${where(line)}: ${option} is not read`,
	);
	return { _tag: "Requirement", line: { requirement, raw, hashes }, warnings: unread };
};

const readLine = (line: Line): Read =>
	line.text.startsWith("-") ? readOption(line) : readRequirement(line);

/**
 * Reads a requirements file as pip does: one PEP 508 requirement on each line,
 * with `--hash` after it, and the option lines `-r`, `-c`, `-e`, the index
 * options and `--require-hashes`. A line ending in `\` goes on on the next,
 * and `#` starts a comment at the start of a line or after whitespace. `-r`
 * adds a file's requirements, and `-c` a file whose every line is a
 * constraint, each found through `included` and each read once as each.
 * A file `-c` includes adds constraints with its own `-c` lines and
 * requirements with its `-r` lines.
 *
 * An editable install, a path, a URL, a direct reference and an index option
 * are warnings, with the credentials of a URL masked, and so is any other
 * option, on a line of its own or after a requirement. A path `-r` or `-c`
 * names may be quoted.
 *
 * Throws `UnrecognizedInputFileError` when no line reads, and
 * `InvalidInputFileError` naming the first line that does not when some do,
 * a `--hash` that is not a sha256, sha384 or sha512 digest in hex, or a file
 * it includes that was not read. A line of the file itself
 * written `name@1.0`, with no URL after the `@`, or starting with `@`, is a
 * spec no requirements file holds, so a file with one is not recognised.
 */
export const readRequirementsFile = (
	filePath: string,
	content: string,
	included: InputFileOptions["included"],
): RequirementsFile => {
	const requirements: Array<RequirementLine> = [];
	const constraints: Array<RequirementLine> = [];
	const warnings: Array<string> = [];
	const unreadable: Array<Line> = [];
	// A file is read once as requirements and once as constraints at most.
	const seen = new Set([`-r ${filePath}`]);
	let read = 0;

	const include = (line: Line, path: string, asConstraints: boolean): void => {
		if (URL_START_RE.test(path)) {
			// Its query can hold a token as well as its user name can.
			const shown = withoutCredentials(path.replace(/[?#].*$/s, ""));
			throw new InvalidInputFileError(
				filePath,
				`${where(line)} includes ${shown}, a URL, which is not fetched. ` +
					"Download it and include the copy.",
			);
		}
		const found = included?.(line.file, path);
		if (found === undefined) {
			throw new InvalidInputFileError(
				filePath,
				`${where(line)} includes ${path}, which was not read`,
			);
		}
		const key = `${asConstraints ? "-c" : "-r"} ${found.path}`;
		if (seen.has(key)) return;
		seen.add(key);
		readFile(found.path, found.content, asConstraints);
	};

	function readFile(file: string, text: string, asConstraints: boolean): void {
		for (const line of linesOf(file, text)) {
			const result = readLine(line);
			if (result._tag === "Unreadable") unreadable.push(line);
			else read += 1;
			if (result._tag === "Warning") warnings.push(result.warning);
			if (result._tag === "Requirement") {
				(asConstraints ? constraints : requirements).push(result.line);
				warnings.push(...result.warnings);
			}
			if (result._tag === "Include") {
				include(line, result.path, result.constraints);
			}
		}
	}

	readFile(filePath, content, false);
	const [first] = unreadable;
	if (first !== undefined) {
		const foreign = unreadable.some(
			(line) => line.file === filePath && FOREIGN_SPEC_RE.test(line.text),
		);
		if (read === 0 || foreign) throw new UnrecognizedInputFileError(filePath);
		throw new InvalidInputFileError(
			filePath,
			`${where(first)}: "${first.text}" is not a requirement`,
		);
	}
	return { requirements, constraints, warnings };
};
