import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { BadArgument, PlatformError } from "effect/PlatformError";
import * as Stream from "effect/Stream";
import type { IFileSystem } from "just-bash/browser";

import { formatBytes } from "@packall/core";

const sizeOf = (input: ByteSize.Input): number => Number(ByteSize.fromInputUnsafe(input));

const TEMP_ROOT = "/tmp";

/**
 * How much this filesystem may hold. `just-bash` defaults to 1 GiB.
 *
 * Every layout keeps the downloaded files in a staging tree until the run ends and writes a second
 * copy beside them, so a run usually needs room for its downloads twice. `per-spec` needs more,
 * because each root's archive repeats what it shares with the others.
 *
 * The ceiling turns a full tab into an error that names the way out. It bounds this filesystem and
 * not the tab's memory: an archive is built in buffers outside it.
 *
 * Exported because the shell gives `just-bash` the same figure.
 */
export const CAPACITY_BYTES = 2 * 1024 * 1024 * 1024;

export type FileSystemOptions = {
	/**
	 * The directory relative paths resolve against. `--out` defaults to `.` and stays unresolved,
	 * so the engine can write `react-18.2.0.tgz` with no directory at all. `IFileSystem` has no
	 * working directory, and would put that file at its root.
	 */
	readonly cwd: string;
	/**
	 * Called with every path the run wrote, other than its own staging. The artifact list comes
	 * from here, because scanning the output directory cannot tell a run's file from one that was
	 * already there.
	 */
	readonly onWrite?: ((path: string) => void) | undefined;
	/**
	 * Called when the run fails for want of room: the filesystem is full, or a second copy of its
	 * downloads could not fit. The engine's error for a failed download keeps the path and drops
	 * the cause, so the caller prints the guidance once the run ends.
	 */
	readonly onFull?: (() => void) | undefined;
	/** `CAPACITY_BYTES` unless a test says otherwise. */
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
	const at = (path: string | URL): string => backing.resolvePath(options.cwd, String(path));

	/** Staging trees this run created, remembered so their files stay out of the artifact list. */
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

	let stagedBytes = 0;

	const attempt = <A>(method: string, path: string, run: () => Promise<A>) =>
		Effect.tryPromise({
			try: run,
			catch: (cause) => {
				const message =
					cause instanceof Error ? cause.message : `${path}: ${String(cause)}`;
				if (!message.includes("ENOSPC")) return failure(method, message);

				options.onFull?.();
				// The original message, `ENOSPC: in-memory filesystem byte limit exceeded`, names
				// an implementation the page mentions nowhere else.
				return failure(method, `this tab's ${formatBytes(capacity)} filesystem is full`);
			},
		});

	/**
	 * Writes `data` to `path`, refusing a staged write once the downloads pass half of the
	 * filesystem. Past that point a run almost always fails when it writes its second copy (see
	 * `CAPACITY_BYTES`). Stopping early saves the rest of the download and an archive's buffers,
	 * though an archive of barely compressed tarballs might have fitted.
	 */
	const write = (method: string, path: string, data: Uint8Array | string, mode?: number) =>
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
			if (mode !== undefined)
				yield* attempt("chmod", resolved, () => backing.chmod(resolved, mode));
			recordWrite(resolved);
		});

	/**
	 * Records where each file of a copied tree landed. Walks the source, because `--out` is often
	 * `.` and already holds the user's own files.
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

	const makeTemp = (prefix: string | undefined, directory?: string) =>
		Effect.gen(function* () {
			const path = backing.resolvePath(
				at(directory ?? TEMP_ROOT),
				`${prefix ?? ""}${suffix()}`,
			);
			yield* attempt("makeTempDirectory", path, () =>
				backing.mkdir(path, { recursive: true }),
			);
			staging.add(path);

			return path;
		});

	const remove = (path: string, recursive: boolean, force: boolean) =>
		attempt("remove", path, () => backing.rm(path, { recursive, force }));

	// Config saves compare file identities before replacing an existing file.
	// The shell exposes opaque tokens, while Effect expects inode numbers.
	const inodes = new Map<string, bigint>();
	function inode(identity: string | undefined) {
		if (identity === undefined) return Option.none<bigint>();
		const ino = inodes.get(identity) ?? BigInt(inodes.size + 1);
		inodes.set(identity, ino);
		return Option.some(ino);
	}
	return FileSystem.makeNoop({
		exists: (path) => attempt("exists", at(path), () => backing.exists(at(path))),

		stat: (path) =>
			attempt("stat", at(path), () => backing.stat(at(path))).pipe(
				Effect.map((info) => toFileInfo(info, inode(info.identity))),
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

		makeTempDirectory: (temporary) => makeTemp(temporary?.prefix, temporary?.directory),

		makeTempDirectoryScoped: (temporary) =>
			Effect.acquireRelease(makeTemp(temporary?.prefix, temporary?.directory), (path) => {
				staging.delete(path);
				return Effect.ignore(remove(path, true, true));
			}),

		writeFile: (path, data, writeOptions) => write("writeFile", path, data, writeOptions?.mode),

		writeFileString: (path, data, writeOptions) =>
			write("writeFileString", path, data, writeOptions?.mode),

		copyFile: (fromPath, toPath) =>
			attempt("copyFile", at(toPath), () => backing.cp(at(fromPath), at(toPath))).pipe(
				Effect.tap(() => Effect.sync(() => recordWrite(at(toPath)))),
			),

		// `--layout dir` and `--layout flat` finish by copying their staging tree into `--out`. The
		// tree is walked, because the artifact list holds files and not directories.
		copy: (fromPath, toPath) =>
			attempt("copy", at(toPath), () =>
				backing.cp(at(fromPath), at(toPath), { recursive: true }),
			).pipe(Effect.andThen(() => recordCopied(at(fromPath), at(toPath)))),

		// `linkOrCopy` tries a hard link first. A linked file is recorded as a copied one is.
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
 * `IFileSystem`'s `stat` lacks some `File.Info` fields. They are `None`, because a page has no
 * answer for `uid` and a zero would look like one.
 */
const toFileInfo = (
	info: {
		isFile: boolean;
		isDirectory: boolean;
		isSymbolicLink: boolean;
		mode: number;
		size: number;
		mtime: Date;
	},
	ino: Option.Option<bigint>,
): FileSystem.File.Info => ({
	type: info.isDirectory ? "Directory" : info.isSymbolicLink ? "SymbolicLink" : "File",
	mtime: Option.some(info.mtime),
	atime: Option.none(),
	birthtime: Option.none(),
	dev: 0n,
	ino,
	mode: info.mode,
	nlink: Option.none(),
	uid: Option.none(),
	gid: Option.none(),
	rdev: Option.none(),
	size: ByteSize.bytes(info.size),
	blksize: Option.none(),
	blocks: Option.none(),
});

const suffix = (): string => globalThis.crypto.randomUUID().slice(0, 8);
