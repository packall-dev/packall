import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { OutputProblem } from "./enums/output-problem.js";
import { OutputError } from "./errors.js";
import type { StagedFile } from "./inventory.js";

const windowsDevice = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i;

export const checkRelative = (relative: string, basename = false, windows = false): void => {
	const parts = relative.split("/");
	if (
		(basename && parts.length !== 1) ||
		/[\\\p{Cc}\p{Cs}]/u.test(relative) ||
		parts.some(
			(part) =>
				part === "" ||
				part === "." ||
				part === ".." ||
				/^[a-z]:/i.test(part) ||
				(windows && (/[<>:"|?*]|[. ]$/.test(part) || windowsDevice.test(part))),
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
			const key = prefix.normalize().toUpperCase().toLowerCase();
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
			let parent = path.resolve(directory);
			while (!(yield* fs.exists(parent))) {
				const next = path.dirname(parent);
				if (parent === next) return;
				parent = next;
			}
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
	);

// The browser filesystem provides stat and realPath, but its noop lstat
// answers NotFound even for a file that exists.
const inspect = (fs: FileSystem.FileSystem, file: string) =>
	fs.lstat(file).pipe(
		Effect.catch((error) => {
			if (error.reason._tag !== "NotFound") return Effect.fail(error);
			return Effect.flatMap(fs.exists(file), (exists) =>
				exists ? fs.stat(file) : Effect.succeed(undefined),
			);
		}),
	);

const safeDestination = (info: FileSystem.File.Info, file: boolean) =>
	file
		? info.type === "File" && Option.getOrElse(info.nlink, () => 1n) === 1n
		: info.type === "Directory";

export const checkOutputTree = (directory: string, paths: readonly string[]) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		if (!(yield* fs.exists(directory))) return;
		const checked = new Set<string>();
		for (const relative of paths) {
			let current = directory;
			const parts = relative.split("/");
			for (const [i, part] of parts.entries()) {
				current = path.join(current, part);
				if (checked.has(current)) continue;
				checked.add(current);
				const info = yield* inspect(fs, current);
				if (info === undefined) break;
				const file = i === parts.length - 1;
				if (!safeDestination(info, file)) {
					return yield* Effect.fail(
						new OutputError(current, "unsafe existing destination"),
					);
				}
			}
		}
	});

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
			const info = yield* inspect(fs, file.path);
			if (info?.type !== "File" || Number(info.size) !== file.bytes) {
				return yield* Effect.fail(
					new OutputError(
						file.path,
						"expected a regular staged file of the measured size",
					),
				);
			}
		}
	});
