/**
 * Paths, resolved against the shell's working directory.
 *
 * `effect/Path`'s posix implementation is *nearly* browser-safe. `resolve`
 * checks whether `process.cwd` exists before calling it — and then, when it does
 * not, assigns the still-`undefined` result and immediately reads `.length` off
 * it. So a relative path resolves fine on Node and throws
 * `Cannot read properties of undefined` in a browser, which surfaces as a run
 * that produces no output at all.
 *
 * Supplying the directory removes the question, and now there is a real one to
 * supply: the terminal has a filesystem and a `cwd`, so `--file package.json`
 * means the same thing here as it does anywhere — the file in front of you.
 * It is read at call time rather than captured, because `cd` moves it.
 */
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

export const layerPath = (cwd: () => string): Layer.Layer<Path.Path> =>
	Layer.effect(Path.Path)(
		Effect.gen(function* () {
			const base = yield* Path.Path;

			return Path.Path.of({
				...base,
				resolve: (...segments: ReadonlyArray<string>) => base.resolve(cwd(), ...segments),
			});
		}),
	).pipe(Layer.provide(Path.layer));
