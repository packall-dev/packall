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
const ignorable = regex("\\p{Default_Ignorable_Code_Point}", "gu");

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

// Lowercase first so both ß and ẞ expand to SS.
const fold = (name: string) => name.toLowerCase().toUpperCase().normalize("NFD");

// Some volumes ignore format characters. Greek subscript iota can expand
// on either side of another combining mark depending on normalization order.
const aliasKeys = (name: string) => {
	const keys = new Set<string>();
	for (const spelling of new Set([name, name.replace(ignorable, "")])) {
		keys.add(fold(spelling.normalize()));
		keys.add(fold(spelling.normalize("NFD")));
	}
	return keys;
};

const recordSpelling = (spellings: Map<string, Set<string>>, name: string) => {
	for (const key of aliasKeys(name)) {
		const seen = spellings.get(key);
		if (seen === undefined) spellings.set(key, new Set([name]));
		else seen.add(name);
	}
};

// Folding only finds candidates. Whether two spellings alias is up to the filesystem.
export const possibleAliases = (paths: readonly string[]) => {
	const siblings = new Map<string, Map<string, Set<string>>>();
	for (const path of paths) {
		let directory = "";
		for (const part of path.split("/")) {
			let names = siblings.get(directory);
			if (names === undefined) {
				names = new Map();
				siblings.set(directory, names);
			}
			// Compare parent spellings as siblings before descending into each one.
			recordSpelling(names, part);
			directory = directory === "" ? part : directory + "/" + part;
		}
	}
	return [...siblings].flatMap(([directory, names]) => {
		const groups = [...names.values()].filter((set) => set.size > 1);
		return groups.length === 0 ? [] : [{ directory, groups }];
	});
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

// Case sensitivity can change at each existing directory. Probe only in the
// nearest existing parent, leaving missing output directories absent.
const probeSiblings = (directory: string, relative: string, groups: readonly Set<string>[]) =>
	Effect.scoped(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const { parent } = yield* existingDirectory(path.join(directory, relative));
			const scratch = yield* fs.makeTempDirectoryScoped({
				directory: parent,
				prefix: "packall-names-",
			});
			const probed = new Set<string>();
			for (const group of groups) {
				for (const name of group) {
					if (probed.has(name)) continue;
					probed.add(name);
					const probe = path.join(scratch, name);
					if (yield* fs.exists(probe)) {
						const paths = [...group].map((part) =>
							relative ? relative + "/" + part : part,
						);
						return yield* Effect.fail(conflict(...paths));
					}
					yield* fs.makeDirectory(probe, { recursive: true });
				}
			}
		}),
	);

export const checkAliases = (directory: string, paths: readonly string[]) =>
	Effect.gen(function* () {
		for (const candidates of possibleAliases(paths)) {
			yield* probeSiblings(directory, candidates.directory, candidates.groups);
		}
	}).pipe(Effect.mapError(asOutputError(directory)));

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

// Without lstat a missing name can alias a dangling link. A listed spelling
// that resolves, on the other hand, is a distinct entry on a sensitive volume.
const listedLink = (fs: FileSystem.FileSystem, path: Path.Path) => {
	const entries = new Map<string, Map<string, Set<string>>>();
	return (missing: string) =>
		Effect.gen(function* () {
			const parent = path.dirname(missing);
			let names = entries.get(parent);
			if (names === undefined) {
				names = new Map();
				for (const name of yield* fs.readDirectory(parent)) recordSpelling(names, name);
				entries.set(parent, names);
			}
			const basename = path.basename(missing);
			for (const key of aliasKeys(basename)) {
				for (const name of names.get(key) ?? []) {
					if (name === basename || !(yield* fs.exists(path.join(parent, name))))
						return true;
				}
			}
			return false;
		});
};

// Keep relative paths relative. Only the filesystem knows the browser shell's cwd.
const existingDirectory = (directory: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		let parent = path.normalize(directory);
		// A trailing separator makes POSIX lstat follow the last link.
		if (parent.endsWith(path.sep) && parent !== path.parse(parent).root)
			parent = parent.slice(0, -1);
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
					? yield* listedLink(fs, path)(missing)
					: (yield* linkInfo(fs, missing)) !== undefined;
			if (dangling)
				return yield* Effect.fail(new OutputError(missing, "broken output directory link"));
		}
		return { parent, missing };
	});

// The browser's noop lstat returns NotFound for every entry. Its stat and
// exists follow links, but readDirectory still lists a dangling link.
const inspectChildren = (fs: FileSystem.FileSystem, path: Path.Path, directory: string) =>
	Effect.gen(function* () {
		if ((yield* linkInfo(fs, directory)) !== undefined) {
			return (file: string) => linkInfo(fs, file);
		}
		const root = yield* fs.realPath(directory);
		const dangling = listedLink(fs, path);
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
				if (yield* dangling(file)) {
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
		const { parent, missing } = yield* existingDirectory(directory);
		if (missing !== undefined) return;
		const inspect = yield* inspectChildren(fs, path, parent);
		const checked = new Map<string, boolean>();
		const checkPath = (relative: string) =>
			Effect.gen(function* () {
				let current = parent;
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
