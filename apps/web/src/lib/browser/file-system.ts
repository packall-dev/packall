import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { BadArgument, PlatformError } from "effect/PlatformError";
import * as Stream from "effect/Stream";
import type { IFileSystem } from "just-bash/browser";

import { bytes as formatBytes, redactCredentials } from "@packall/cli-core";

const sizeOf = (input: ByteSize.Input): number => Number(ByteSize.fromInputUnsafe(input));

/** Where temporary staging trees go, out of the way of anything a user typed. */
const TEMP_ROOT = "/tmp";

/**
 * How much this filesystem may hold, which is a number somebody has to choose.
 *
 * `just-bash` defaults to 1 GiB and it is genuinely reachable. Every layout
 * keeps the downloaded files in a staging tree until the run ends and writes a
 * second copy beside them: the archive for `single` and `per-spec`, and a
 * recursive copy out of staging for `dir` and `flat`. Hard links share bytes
 * here and copies do not. A copy is exactly as large as the downloads, and an
 * archive of compressed tarballs is about as large, so a run usually needs room
 * for its downloads twice over. `per-spec` needs more, because each root's
 * archive repeats what it shares with the others. A tarball that was barely
 * compressed can shrink in an archive, so `single` can occasionally need less.
 *
 * Doubled rather than removed, and the reason is what happens on the other
 * side of it. A ceiling produces an error naming the way out; no ceiling
 * produces a tab whose allocator gives out, which is a page that vanishes with
 * nothing written anywhere. The ceiling bounds this filesystem, not the tab's
 * memory: an archive is built in buffers outside it, so a tab short of memory
 * can still give out on a run below it.
 *
 * Exported because the shell hands the same figure to `just-bash`, and two
 * copies of a number are one edit away from disagreeing.
 */
export const CAPACITY_BYTES = 2 * 1024 * 1024 * 1024;

export type FileSystemOptions = {
	/**
	 * The working directory relative paths are relative *to*.
	 *
	 * Not optional, and not a detail. `--out` defaults to `.` and that default
	 * is deliberately left unresolved — a `Flag.Directory` default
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
	/**
	 * Called when the run fails for want of room: the filesystem is full, or its
	 * downloads have passed the point where a second copy of them could fit.
	 *
	 * A callback rather than a message alone, because the engine wraps a failed
	 * download in an error of its own that keeps the path and drops the cause.
	 * Whoever runs the command prints what to do about it once the run ends.
	 */
	readonly onFull?: (() => void) | undefined;
	/** How much the backing filesystem holds. `CAPACITY_BYTES` unless a test says otherwise. */
	readonly capacityBytes?: number | undefined;
};

const failure = (method: string, description: string) =>
	new PlatformError(new BadArgument({ module: "FileSystem", method, description }));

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

	const capacity = options.capacityBytes ?? CAPACITY_BYTES;

	/** Bytes written into this run's staging trees, which is what it downloaded. */
	let stagedBytes = 0;

	const attempt = <A>(method: string, path: string, run: () => Promise<A>) =>
		Effect.tryPromise({
			try: run,
			catch: (cause) => {
				const message =
					cause instanceof Error ? cause.message : `${path}: ${String(cause)}`;
				if (!message.includes("ENOSPC")) return failure(method, message);

				options.onFull?.();
				// What arrives is `ENOSPC: in-memory filesystem byte limit exceeded
				// (2147483648 bytes)`, which names an implementation this page
				// mentions nowhere else.
				return failure(method, `this tab's ${formatBytes(capacity)} filesystem is full`);
			},
		});

	/**
	 * Writes `data` to `path`, refusing a staged write once the downloads pass
	 * half of the filesystem.
	 *
	 * Past that point a run almost always fails when it writes its second copy
	 * (see `CAPACITY_BYTES`), so this stops it early. That saves the rest of the
	 * download and, for a layout that archives, the archive's buffers, which are
	 * the largest allocation a run makes. It is a cutoff, not proof: an archive
	 * of barely compressed tarballs might have fitted.
	 */
	const write = (method: string, path: string, data: Uint8Array | string) =>
		Effect.gen(function* () {
			const resolved = at(path);
			const staged = isStaged(resolved);

			if (staged) {
				const size =
					typeof data === "string"
						? new TextEncoder().encode(data).byteLength
						: data.byteLength;
				if ((stagedBytes + size) * 2 > capacity) {
					options.onFull?.();
					return yield* Effect.fail(
						failure(
							method,
							`this run has downloaded ${formatBytes(stagedBytes)}, and finishing usually needs ` +
								`room for a second copy, more than this tab's ${formatBytes(capacity)} filesystem holds`,
						),
					);
				}
				stagedBytes += size;
			}

			yield* attempt(method, resolved, () => backing.writeFile(resolved, data));
			recordWrite(resolved);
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

		// The backing store holds each file whole, so the stream is one chunk, sliced to the range.
		stream: (path, range) =>
			Stream.fromEffect(
				attempt("stream", at(path), () => backing.readFileBuffer(at(path))).pipe(
					Effect.map((bytes) => {
						const start = range?.offset === undefined ? 0 : sizeOf(range.offset);
						const length =
							range?.bytesToRead === undefined
								? bytes.length
								: sizeOf(range.bytesToRead);
						return bytes.subarray(start, start + length);
					}),
				),
			),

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

		writeFile: (path, data) => write("writeFile", path, data),

		writeFileString: (path, data) => write("writeFileString", path, data),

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
	dev: 0n,
	ino: Option.none(),
	mode: info.mode,
	nlink: Option.none(),
	uid: Option.none(),
	gid: Option.none(),
	rdev: Option.none(),
	size: ByteSize.bytes(info.size),
	blksize: Option.none(),
	blocks: Option.none(),
});

/** Enough randomness that two runs in one tab cannot collide. */
const suffix = (): string => globalThis.crypto.randomUUID().slice(0, 8);

const LOCAL_RUNNERS: Readonly<Record<string, string>> = {
	packall: "npx @packall/cli",
	npmb: "npx --package @packall/npm npmb",
	pypib: "npx --package @packall/pypi pypib",
};

/**
 * What to do about a run that ran out of room, or stopped because it was about
 * to, printed after the error it failed with.
 *
 * The figures are this tab's: the filesystem's size is a number this page
 * chose. The ways out are the ones that change that arithmetic. Platform
 * binaries are often most of a large bundle, so narrowing `--platform` comes
 * first. Splitting the specs makes each run smaller, but only once the last
 * bundle is deleted, because finished bundles stay in the filesystem. A
 * workstation writes to disk, where none of this applies. A URL in the
 * command loses its credentials, as it does in every error.
 *
 * Colour marks the parts: a yellow heading, cyan actions and bold commands.
 * The commands stay in the normal foreground, not green, which the prompt's
 * `user@guest` already uses. The text reads the same with the escape codes
 * stripped.
 */
export const fullGuidance = (
	program: string,
	args: ReadonlyArray<string>,
	capacityBytes: number = CAPACITY_BYTES,
): string => {
	const runner = LOCAL_RUNNERS[program] ?? program;
	const quoted = args.map(shellArgument);
	const command = quoted.every((argument) => argument !== undefined)
		? bold([runner, ...quoted].join(" "))
		: `${runner}, with the arguments you gave here`;

	return [
		"",
		yellow("Out of room in this tab"),
		"This run ran out of room, or stopped because it was about to.",
		"",
		`Tab filesystem: ${formatBytes(capacityBytes)} · Download cutoff: about ${formatBytes(capacityBytes / 2)}`,
		"A run usually needs room for its downloads twice over, once for the files and",
		"once for the bundle. Bundles from earlier runs take room too.",
		"",
		cyan("Use fewer platforms"),
		`  ${bold("--platform linux-x64,win32-x64")}`,
		"",
		cyan("Split into smaller runs"),
		"  Download each bundle, then delete it (rm, or Delete in the Artifacts panel)",
		"  before the next run.",
		"",
		`${cyan("Run locally")} in bash, zsh or PowerShell`,
		`  ${command}`,
		"",
	].join("\n");
};

/** Bold yellow, the terminal's warning colour. */
const yellow = (text: string): string => `\u001b[1;33m${text}\u001b[0m`;

const cyan = (text: string): string => `\u001b[36m${text}\u001b[0m`;

const bold = (text: string): string => `\u001b[1m${text}\u001b[0m`;

/** An argument that needs no quoting in bash, zsh or PowerShell. */
const BARE_ARGUMENT = /^[\w./:=+-]+$/;

/** Printable ASCII other than the apostrophe, which single quotes keep literal in all three. */
const QUOTABLE_ARGUMENT = /^[\x20-\x26\x28-\x7e]*$/;

/**
 * `argument` as bash, zsh and PowerShell all read it back literally, or
 * `undefined` where no one spelling does.
 *
 * Single quotes turn off every expansion in all three, so `$HOME`, `$(…)` and
 * backticks stay as typed. Only printable ASCII is quoted: PowerShell also
 * ends a single-quoted string at the typographic quotes U+2018 to U+201B, and
 * the apostrophe is escaped differently in each shell. An argument holding
 * anything else gets no spelling, so a copied line cannot run a second command.
 */
const shellArgument = (argument: string): string | undefined => {
	if (!QUOTABLE_ARGUMENT.test(argument)) return;
	// A qualified package such as npm:ms@2 is not URL userinfo.
	const shown = /https?:|:[/\\]/i.test(argument) ? redactCredentials(argument) : argument;
	return BARE_ARGUMENT.test(shown) ? shown : `'${shown}'`;
};
