import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

/** Where the shell starts, and where attached files land. */
export const HOME = "/home/user";

/**
 * A path as a shell would print it, with the home directory as `~`. A path outside home is printed
 * in full.
 */
export const shortenHome = (path: string): string =>
	path === HOME ? "~" : path.startsWith(`${HOME}/`) ? `~${path.slice(HOME.length)}` : path;

/**
 * The mark that stands in for the leading separator of an absolute path: U+2215 DIVISION SLASH,
 * which looks like `/`. A file tree splits a path on `/`, so a real separator would open
 * `/tmp/out/react.tgz` with a nameless folder.
 *
 * It never reaches the shell. `resolveFromHome` puts the real separator back.
 */
export const ROOT_MARK = "∕";

/**
 * A path as typed from the home directory, which is how the artifact tree draws it. Keeping `~`
 * would add a row for home, a folder no run made.
 *
 * A path outside home starts with `ROOT_MARK`, so `~/tmp/x.tgz` becomes `tmp/x.tgz` and
 * `/tmp/x.tgz` becomes `∕tmp/x.tgz`. Nothing this returns begins with a separator, which the tree
 * relies on.
 */
export const relativeToHome = (path: string): string => {
	if (path.startsWith(`${HOME}/`)) return path.slice(HOME.length + 1);

	return path.startsWith("/") ? `${ROOT_MARK}${path.slice(1)}` : path;
};

/** Reverses `relativeToHome`, for text that goes from a row to the shell. */
export const resolveFromHome = (path: string): string =>
	path.startsWith(ROOT_MARK) ? `/${path.slice(ROOT_MARK.length)}` : `${HOME}/${path}`;

export const layerPath = (cwd: () => string): Layer.Layer<Path.Path> =>
	Layer.effect(Path.Path)(
		Effect.gen(function* () {
			const base = yield* Path.Path;
			const resolve = (...segments: ReadonlyArray<string>) =>
				base.resolve(cwd(), ...segments);

			return Path.Path.of({
				...base,
				// `effect/Path`'s posix `resolve` checks for `process.cwd`, then reads
				// `.length` off the still-undefined result, so any relative path throws
				// in a browser. The shell's `cwd` is supplied instead, read per call
				// because `cd` moves it.
				resolve,
				// Effect's relative calls its own resolve internally. Give it
				// absolute paths even when --out defaults to ".".
				relative: (from, to) => base.relative(resolve(from), resolve(to)),
			});
		}),
	).pipe(Layer.provide(Path.layer));
