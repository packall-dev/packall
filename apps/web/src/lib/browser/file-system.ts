/**
 * The terminal's filesystem, as the engine sees it.
 *
 * There is one filesystem in the page and this is a view onto it. `just-bash`
 * owns it — `ls`, `cat`, `mkdir` and a redirect all operate on the same tree —
 * and everything `packall` does goes through `effect/FileSystem`, so the only
 * thing needed to make a command written for a workstation work in a tab is a
 * translation between the two interfaces. That is this file, and it is why
 * `--out ./bundles` produces a directory you can then `ls`.
 *
 * Both sides are promise-shaped and path-shaped, so the translation is nearly
 * mechanical. The parts that are not:
 *
 * - **Errors.** `IFileSystem` throws; `effect/FileSystem` fails. Every call is
 *   wrapped, and the reason a caller gets is the message the backend produced
 *   rather than a generic one, because `ENOENT` naming the path is most of
 *   what a filesystem error is worth.
 * - **Temporary directories.** `IFileSystem` has no concept of one, so they
 *   are made under `/tmp` and removed when the scope closes, which is what
 *   `bundleResolved` already relies on.
 * - **What counts as an artifact.** Writes are recorded so the page can offer
 *   the bundle for download afterwards, and staging writes are not — see
 *   below, where the distinction is made by construction rather than by
 *   pattern-matching a path.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { BadArgument, PlatformError } from "effect/PlatformError";
import type { IFileSystem } from "just-bash/browser";

/** Where temporary staging trees go, out of the way of anything a user typed. */
const TEMP_ROOT = "/tmp";

/**
 * How much this filesystem may hold, which is a number somebody has to choose.
 *
 * `just-bash` defaults to 1 GiB and it is genuinely reachable: `per-spec`
 * writes one archive per root, so a `--file package.json` run with thirty
 * dependencies packs thirty archives — the closure is downloaded once and
 * hard-linked, which costs nothing here because the in-memory filesystem
 * shares the bytes, but each *archive* is new bytes and there is one per root.
 *
 * Doubled rather than removed, and the reason is what happens on the other
 * side of it. A ceiling produces an error naming the way out; no ceiling
 * produces a tab whose allocator gives out, which is a page that vanishes with
 * nothing written anywhere. This number is the largest run that can still fail
 * in words.
 *
 * Exported because the message that reports hitting it names the figure, and
 * two copies of a number are one edit away from disagreeing.
 */
export const CAPACITY_BYTES = 2 * 1024 * 1024 * 1024;

export type FileSystemOptions = {
	/**
	 * The working directory relative paths are relative *to*.
	 *
	 * Not optional, and not a detail. `--out` defaults to `.` and that default
	 * is deliberately left unresolved — a `Flag.directory` default
	 * short-circuits the primitive — so `bundleResolved` writes
	 * `react-18.2.0.tgz`, with no directory at all. On Node that lands in the
	 * process's working directory. `IFileSystem` has no such notion, so without
	 * this the archive is written to a path relative to the filesystem root:
	 * invisible to `ls`, absent from `download`, and reported by the summary at
	 * a path that does not exist. Resolving on the way in is what a real
	 * filesystem does, and it is the only place that knows.
	 */
	readonly cwd: string;
	/**
	 * Called with every path the run wrote, other than its own staging.
	 *
	 * This is where the artifact list comes from, and the reason it is a
	 * callback on the *filesystem* rather than a scan of the output directory
	 * afterwards: a scan cannot tell a file this run produced from one that was
	 * already sitting there, and offering somebody their own file back as
	 * though the tool had made it is worse than offering nothing.
	 */
	readonly onWrite?: ((path: string) => void) | undefined;
};

export const layerFileSystem = (
	backing: IFileSystem,
	options: FileSystemOptions,
): Layer.Layer<FileSystem.FileSystem> =>
	Layer.succeed(FileSystem.FileSystem)(make(backing, options));

const make = (backing: IFileSystem, options: FileSystemOptions): FileSystem.FileSystem => {
	/** Every path in, resolved the way a process with a `cwd` would resolve it. */
	const at = (path: string | URL): string => backing.resolvePath(options.cwd, String(path));

	/**
	 * Staging trees this run created.
	 *
	 * Everything `bundleResolved` writes passes through here twice — once into
	 * a staging tree, once into the finished archive — and only the second is
	 * something anybody wants. Remembering which directories we handed out is
	 * exact, where guessing from the path is a rule that a differently
	 * configured `--out` would eventually break.
	 */
	const staging = new Set<string>();

	const isStaged = (path: string): boolean => {
		for (const directory of staging) {
			if (path === directory || path.startsWith(`${directory}/`)) return true;
		}

		return false;
	};

	const recordWrite = (path: string) => {
		if (options.onWrite === undefined || isStaged(path)) return;
		options.onWrite(path);
	};

	const attempt = <A>(method: string, path: string, run: () => Promise<A>) =>
		Effect.tryPromise({
			try: run,
			catch: (cause) =>
				new PlatformError(
					new BadArgument({
						module: "FileSystem",
						method,
						description: describe(cause, path),
					}),
				),
		});

	/**
	 * Records where each file of a copied tree landed.
	 *
	 * Walks the *source* and maps each path onto the destination, rather than
	 * walking the destination afterwards. `--out` is frequently `.`, which
	 * already holds whatever the user put there — a `package.json` they are
	 * about to bundle from, most obviously — and walking the destination would
	 * offer those back as though this run had produced them. Which is the thing
	 * `onWrite` exists to avoid.
	 *
	 * Bundle trees are three levels at most — `name/-/file.tgz` — so the
	 * recursion has nowhere to run away to.
	 */
	const recordCopied = (from: string, to: string): Effect.Effect<void, PlatformError> =>
		Effect.gen(function* () {
			const info = yield* attempt("copy", from, () => backing.stat(from));

			if (!info.isDirectory) {
				yield* Effect.sync(() => recordWrite(to));
				return;
			}

			const entries = yield* attempt("copy", from, () => backing.readdir(from));
			for (const entry of entries) yield* recordCopied(`${from}/${entry}`, `${to}/${entry}`);
		});

	const makeTemp = (prefix: string | undefined) =>
		Effect.gen(function* () {
			const path = `${TEMP_ROOT}/${prefix ?? ""}${suffix()}`;
			yield* attempt("makeTempDirectory", path, () =>
				backing.mkdir(path, { recursive: true }),
			);
			staging.add(path);

			return path;
		});

	const remove = (path: string, recursive: boolean, force: boolean) =>
		attempt("remove", path, () => backing.rm(path, { recursive, force }));

	return FileSystem.makeNoop({
		exists: (path) => attempt("exists", at(path), () => backing.exists(at(path))),

		stat: (path) =>
			attempt("stat", at(path), () => backing.stat(at(path))).pipe(
				Effect.map((info) => toFileInfo(info)),
			),

		readFile: (path) => attempt("readFile", at(path), () => backing.readFileBuffer(at(path))),

		readFileString: (path) =>
			attempt("readFileString", at(path), () => backing.readFile(at(path))),

		readDirectory: (path) =>
			attempt("readDirectory", at(path), () => backing.readdir(at(path))),

		makeDirectory: (path, directoryOptions) =>
			attempt("makeDirectory", at(path), () =>
				backing.mkdir(at(path), { recursive: directoryOptions?.recursive ?? false }),
			),

		makeTempDirectory: (temporary) => makeTemp(temporary?.prefix),

		makeTempDirectoryScoped: (temporary) =>
			Effect.acquireRelease(makeTemp(temporary?.prefix), (path) => {
				staging.delete(path);
				return Effect.ignore(remove(path, true, true));
			}),

		writeFile: (path, data) =>
			attempt("writeFile", at(path), () => backing.writeFile(at(path), data)).pipe(
				Effect.tap(() => Effect.sync(() => recordWrite(at(path)))),
			),

		writeFileString: (path, data) =>
			attempt("writeFileString", at(path), () => backing.writeFile(at(path), data)).pipe(
				Effect.tap(() => Effect.sync(() => recordWrite(at(path)))),
			),

		copyFile: (fromPath, toPath) =>
			attempt("copyFile", at(toPath), () => backing.cp(at(fromPath), at(toPath))).pipe(
				Effect.tap(() => Effect.sync(() => recordWrite(at(toPath)))),
			),

		// `--layout dir` and `--layout flat` both finish by copying their staging
		// tree into `--out`, and without this they failed there — `makeNoop`
		// answers an unimplemented method with `NotFound`, so the run reported
		// "could not write output tree" after downloading everything.
		//
		// The tree is walked afterwards rather than the directory being recorded
		// as one write, because the artifact list is a list of *files* somebody
		// can download. One entry naming a directory is not something the page
		// can offer.
		copy: (fromPath, toPath) =>
			attempt("copy", at(toPath), () =>
				backing.cp(at(fromPath), at(toPath), { recursive: true }),
			).pipe(Effect.andThen(() => recordCopied(at(fromPath), at(toPath)))),

		// Hard links are what `linkOrCopy` reaches for first, and the in-memory
		// filesystem implements them. The destination is recorded either way —
		// from the point of view of somebody downloading a bundle, a linked
		// file and a copied one are the same file.
		link: (fromPath, toPath) =>
			attempt("link", at(toPath), () => backing.link(at(fromPath), at(toPath))).pipe(
				Effect.tap(() => Effect.sync(() => recordWrite(at(toPath)))),
			),

		rename: (oldPath, newPath) =>
			attempt("rename", at(newPath), () => backing.mv(at(oldPath), at(newPath))).pipe(
				Effect.tap(() => Effect.sync(() => recordWrite(at(newPath)))),
			),

		remove: (path, removeOptions) =>
			remove(at(path), removeOptions?.recursive ?? false, removeOptions?.force ?? false),

		realPath: (path) => attempt("realPath", at(path), () => backing.realpath(at(path))),

		access: (path) =>
			attempt("access", at(path), () => backing.stat(at(path))).pipe(Effect.asVoid),

		chmod: (path, mode) => attempt("chmod", at(path), () => backing.chmod(at(path), mode)),
	});
};

/**
 * `IFileSystem`'s `stat` and `effect/FileSystem`'s `File.Info` overlap on the
 * few fields anything here reads. The rest are `None` rather than invented:
 * a page has no answer for `uid`, and a plausible-looking zero is a worse
 * answer than an absent one.
 */
const toFileInfo = (info: {
	isFile: boolean;
	isDirectory: boolean;
	isSymbolicLink: boolean;
	mode: number;
	size: number;
	mtime: Date;
}): FileSystem.File.Info => ({
	type: info.isDirectory ? "Directory" : info.isSymbolicLink ? "SymbolicLink" : "File",
	mtime: Option.some(info.mtime),
	atime: Option.none(),
	birthtime: Option.none(),
	dev: 0,
	ino: Option.none(),
	mode: info.mode,
	nlink: Option.none(),
	uid: Option.none(),
	gid: Option.none(),
	rdev: Option.none(),
	size: FileSystem.Size(info.size),
	blksize: Option.none(),
	blocks: Option.none(),
});

/** Enough randomness that two runs in one tab cannot collide. */
const suffix = (): string => globalThis.crypto.randomUUID().slice(0, 8);

const describe = (cause: unknown, path: string): string => {
	const message = cause instanceof Error ? cause.message : `${path}: ${String(cause)}`;

	return message.includes("ENOSPC") ? outOfRoom : message;
};

/**
 * Running out of room, said in terms somebody can act on.
 *
 * What arrives from the filesystem is
 * `ENOSPC: in-memory filesystem byte limit exceeded (2147483648 bytes)`, which
 * is true and useless: it names an implementation this page never mentions
 * anywhere else, and it does not say that the same command with one more flag
 * would have fitted. `per-spec` is the layout that fills a tab — one archive
 * per root, each holding its whole closure — and `single` is one archive
 * holding each package once, which is usually a fraction of the size.
 *
 * The other way out is named too, because for a large enough `package.json`
 * there is no flag that makes it fit in a browser, and a message that only
 * offers something that will not work is worse than one that admits it.
 */
const outOfRoom =
	`this tab's filesystem is full (${Math.round(CAPACITY_BYTES / 1024 / 1024 / 1024)} GB). ` +
	"A per-spec run writes one archive per package and can outgrow it — try --layout single, " +
	"which packs one archive with each package once, or run the same command on your machine.";
