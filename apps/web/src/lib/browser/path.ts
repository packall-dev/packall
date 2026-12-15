import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

/** Where the shell starts, and where attached files land. */
export const HOME = "/home/user";

/**
 * A path as a shell would print it, with the home directory as `~`.
 *
 * Not merely cosmetic: `/home/user` is the same eleven characters in front of
 * almost every path this page shows, so it is where the eye starts and it never
 * carries information. `~` is the abbreviation every shell already made, which
 * is why the prompt uses it too.
 *
 * Anything *outside* home is printed in full, because that is the case where
 * the prefix is the whole point — `--out /tmp/x` really did write somewhere
 * else, and a run that put files where you did not expect is exactly the run
 * whose paths have to be legible.
 */
export const shortenHome = (path: string): string =>
	path === HOME ? "~" : path.startsWith(`${HOME}/`) ? `~${path.slice(HOME.length)}` : path;

/**
 * The mark that stands in for the leading separator of an absolute path.
 *
 * U+2215 DIVISION SLASH, which draws as a solidus and is not one. A file tree
 * splits a path on `/`, so `/tmp/out/react.tgz` opens with an empty segment and
 * `--out /tmp/…` drew a nameless folder at the top of the panel with `tmp`
 * inside it — a row for the separator itself. Swapping the character for one
 * that looks the same and is not a separator makes `∕tmp` the top-level row it
 * reads as.
 *
 * It never reaches the shell. `resolveFromHome` puts the real separator back,
 * and the tooltip on a row shows the real path rather than this one.
 */
export const ROOT_MARK = "∕";

/**
 * A path as you would type it standing in the home directory.
 *
 * Which is where the shell starts, and where a run writes unless `--out` says
 * otherwise — so this is the form a command in the terminal beside the panel
 * would use, and the form the artifact tree draws.
 *
 * It exists because the alternative put `~` at the top of that tree as a row of
 * its own: a folder nobody made, holding everything, offering to be renamed and
 * downloaded and deleted like the bundle directories under it. Dropping the
 * prefix drops the row, and what is left at the top level is what a run
 * actually wrote.
 *
 * **A path outside home keeps its root, as a mark rather than a separator.**
 * That is what makes this reversible — `~/tmp/x.tgz` becomes `tmp/x.tgz` and
 * `/tmp/x.tgz` becomes `∕tmp/x.tgz`, so the two never collide and the way back
 * is a question about the first character rather than a guess.
 *
 * **Nothing this returns begins with a separator**, which the tree relies on:
 * every path it is given has a real first segment, so the first segment is
 * never the empty string.
 */
export const relativeToHome = (path: string): string => {
	if (path.startsWith(`${HOME}/`)) return path.slice(HOME.length + 1);

	return path.startsWith("/") ? `${ROOT_MARK}${path.slice(1)}` : path;
};

/** The way back, for text that came off a row and is going to the shell. */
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
