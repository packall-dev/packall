import { regex } from "arkregex";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";

import { OutputProblem } from "./enums/output-problem.js";
import { OutputError } from "./errors.js";
import type { StagedFile } from "./inventory.js";

const windowsDevice = regex(
	"^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\\$|conout\\$) *(?:\\.|$)",
	"i",
);
const unsafeCharacters = regex("[\\\\\\p{Cc}\\p{Cs}]", "u");
const drivePrefix = regex("^[a-z]:", "i");
const windowsCharacters = regex('[<>:"|?*]|[. ]$');

export const checkRelative = (relative: string, basename = false, windows = false): void => {
	const parts = relative.split("/");
	if (
		(basename && parts.length !== 1) ||
		unsafeCharacters.test(relative) ||
		parts.some(
			(part) =>
				part === "" ||
				part === "." ||
				part === ".." ||
				drivePrefix.test(part) ||
				(windows && (windowsCharacters.test(part) || windowsDevice.test(part))),
		)
	) {
		throw new OutputError(
			"bundle",
			`unsafe relative ${basename ? "name" : "path"} ${JSON.stringify(relative)}`,
		);
	}
};

const conflict = (...paths: string[]) =>
	new OutputError("bundle", `conflicting destinations at ${paths.join(", ")}`, {
		problem: OutputProblem.NameConflict,
	});

// Folding only finds candidates. Whether two spellings alias is up to the filesystem.
export const possibleAliases = (paths: readonly string[]) => {
	const spellings = new Map<string, Set<string>>();
	for (const path of paths) {
		let prefix = "";
		for (const part of path.split("/")) {
			prefix = prefix === "" ? part : `${prefix}/${part}`;
			// Lowercase first so both ß and ẞ expand to SS before comparison.
			const key = prefix.normalize().toLowerCase().toUpperCase().normalize();
			const seen = spellings.get(key);
			if (seen === undefined) spellings.set(key, new Set([prefix]));
			else seen.add(prefix);
		}
	}
	return [...spellings.values()].filter((set) => set.size > 1);
};

export const checkDestinations = (paths: readonly string[], windows: boolean): void => {
	const files = new Set<string>();
	const directories = new Map<string, string>();
	for (const path of paths) {
		checkRelative(path, false, windows);
		if (files.has(path)) throw conflict(path);
		const child = directories.get(path);
		if (child !== undefined) throw conflict(path, child);
		files.add(path);
		for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
			const prefix = path.slice(0, i);
			if (files.has(prefix)) throw conflict(prefix, path);
			directories.set(prefix, path);
		}
	}
};

// Probe only ambiguous names, in a private sibling on the same volume. A missing
// output directory must stay missing when a plan fails.
export const checkAliases = (directory: string, paths: readonly string[]) =>
	Effect.scoped(
		Effect.gen(function* () {
			const candidates = possibleAliases(paths);
			if (candidates.length === 0) return;
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const parent = yield* existingDirectory(directory);
			const scratch = yield* fs.makeTempDirectoryScoped({
				directory: parent,
				prefix: "packall-names-",
			});
			for (const group of candidates) {
				for (const name of group) {
					const probe = path.join(scratch, ...name.split("/"));
					if (yield* fs.exists(probe)) {
						return yield* Effect.fail(conflict(...group));
					}
					yield* fs.makeDirectory(probe, { recursive: true });
				}
			}
		}),
	).pipe(Effect.mapError(asOutputError(directory)));

const asOutputError = (directory: string) => (cause: PlatformError | OutputError) =>
	cause instanceof OutputError
		? cause
		: new OutputError(directory, "could not inspect bundle paths", { cause });

const linkInfo = (fs: FileSystem.FileSystem, file: string) =>
	fs
		.lstat(file)
		.pipe(
			Effect.catch((error) =>
				error.reason._tag === "NotFound" ? Effect.succeed(undefined) : Effect.fail(error),
			),
		);

// Keep relative paths relative. Only the filesystem knows the browser shell's cwd.
const existingDirectory = (directory: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		let parent = path.normalize(directory);
		let missing: string | undefined;
		while (!(yield* fs.exists(parent))) {
			const next = path.dirname(parent);
			if (parent === next)
				return yield* Effect.fail(
					new OutputError(directory, "no existing output directory ancestor"),
				);
			missing = parent;
			parent = next;
		}
		if ((yield* fs.stat(parent)).type !== "Directory") {
			return yield* Effect.fail(new OutputError(parent, "expected an output directory"));
		}
		if (missing !== undefined) {
			const dangling =
				(yield* linkInfo(fs, parent)) === undefined
					? (yield* fs.readDirectory(parent)).includes(path.basename(missing))
					: (yield* linkInfo(fs, missing)) !== undefined;
			if (dangling)
				return yield* Effect.fail(new OutputError(missing, "broken output directory link"));
		}
		return parent;
	});

// The browser's noop lstat returns NotFound for every entry. Its stat and
// exists follow links, but readDirectory still lists a dangling link.
const inspectChildren = (fs: FileSystem.FileSystem, path: Path.Path, directory: string) =>
	Effect.gen(function* () {
		if ((yield* linkInfo(fs, directory)) !== undefined) {
			return (file: string) => linkInfo(fs, file);
		}
		const root = yield* fs.realPath(directory);
		const entries = new Map<string, Set<string>>();
		return (file: string, relative: string) =>
			Effect.gen(function* () {
				if (yield* fs.exists(file)) {
					const expected = path.join(root, relative);
					if ((yield* fs.realPath(file)) !== expected) {
						return yield* Effect.fail(
							new OutputError(file, "unsafe existing destination"),
						);
					}
					return yield* fs.stat(file);
				}
				const parent = path.dirname(file);
				let names = entries.get(parent);
				if (names === undefined) {
					names = new Set(yield* fs.readDirectory(parent));
					entries.set(parent, names);
				}
				if (names.has(path.basename(file))) {
					return yield* Effect.fail(new OutputError(file, "broken destination link"));
				}
				return undefined;
			});
	});

const safeDestination = (info: FileSystem.File.Info, file: boolean) =>
	file
		? info.type === "File" && Option.getOrElse(info.nlink, () => 1n) === 1n
		: info.type === "Directory";

export const checkOutputTree = (directory: string, paths: readonly string[]) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		if ((yield* existingDirectory(directory)) !== path.normalize(directory)) return;
		const inspect = yield* inspectChildren(fs, path, directory);
		const checked = new Map<string, boolean>();
		const checkPath = (relative: string) =>
			Effect.gen(function* () {
				let current = directory;
				const parts = relative.split("/");
				for (const [i, part] of parts.entries()) {
					current = path.join(current, part);
					const known = checked.get(current);
					if (known === false) return;
					if (known === true) continue;
					const info = yield* inspect(current, parts.slice(0, i + 1).join("/"));
					checked.set(current, info !== undefined);
					if (info === undefined) return;
					const file = i === parts.length - 1;
					if (!safeDestination(info, file)) {
						return yield* Effect.fail(
							new OutputError(current, "unsafe existing destination"),
						);
					}
				}
			});
		for (const relative of paths) yield* checkPath(relative);
	}).pipe(Effect.mapError(asOutputError(directory)));

const isOutside = (path: Path.Path, relative: string) =>
	relative === "" ||
	relative === ".." ||
	relative.startsWith(`..${path.sep}`) ||
	path.isAbsolute(relative);

export const checkStagedFiles = (directory: string, files: Iterable<StagedFile>) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const root = yield* fs.realPath(directory);
		for (const file of files) {
			const relative = path.relative(directory, file.path);
			if (
				isOutside(path, relative) ||
				(yield* fs.realPath(file.path)) !== path.join(root, relative)
			) {
				return yield* Effect.fail(
					new OutputError(directory, "payload escapes staging or follows a link"),
				);
			}
			const info = (yield* linkInfo(fs, file.path)) ?? (yield* fs.stat(file.path));
			if (info.type !== "File" || Number(info.size) !== file.bytes) {
				return yield* Effect.fail(
					new OutputError(
						file.path,
						"expected a regular staged file of the measured size",
					),
				);
			}
		}
	}).pipe(Effect.mapError(asOutputError(directory)));
