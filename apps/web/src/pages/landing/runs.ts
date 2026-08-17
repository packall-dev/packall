/**
 * Recorded runs.
 *
 * Every string below is the real CLI's real output, captured by running the
 * command against the real registry and pasting what came back. None of it is
 * written by hand, and none of it is trimmed to look better — the counts, the
 * elapsed times and the reproduce-this line are whatever that run produced.
 *
 * That matters more here than anywhere else on the site, because a landing page
 * is the one place a tool is describing itself with nobody checking. `/run`
 * exists so nobody has to take these on trust; these exist so the argument can
 * be made before somebody has clicked anything.
 *
 * **They are all `--dry-run`**, which is not a way of avoiding a real one. It is
 * the command worth leading with: resolution is cheap and downloads are not, so
 * the first thing anybody should type against an unfamiliar dependency tree is
 * the one that fetches nothing and tells them how big the real one would be.
 */

export type Run = {
	/** What was typed, without the shell's prompt. */
	readonly command: string;
	/** Everything the command printed, verbatim. */
	readonly output: string;
};

/**
 * One package, and the two it drags in behind it.
 *
 * The whole argument in nine lines: `react-dom` is one name and three packages,
 * and the difference between those two numbers is the reason this tool exists.
 */
export const closure: Run = {
	command: "packall react-dom@19.2.8 --dry-run",
	output: `Checking registry…
Resolving 1 spec…
  resolved 3 packages in 3s

Dry run — nothing downloaded. 3 packages would be bundled:
  react-dom → 19.2.8  (3 packages in closure)

  Re-run without --dry-run to fetch them:

    packall react-dom@19.2.8`,
};

/**
 * A whole project, pinned to the lockfile sitting beside it.
 *
 * The `pinned by` line is the interesting one, and it is printed without being
 * asked for: the run found a lockfile and says so, because a range that resolves
 * fresh is right for "make this installable offline" and wrong for "bundle what
 * CI actually installed", and the two are indistinguishable from the command.
 */
export const project: Run = {
	command: "packall --file package.json --prod --dry-run",
	output: `Checking registry…
Resolving 3 specs…
  resolved 80 packages in 1s

  pinned by ./package-lock.json (npm, lockfileVersion 3)

Dry run — nothing downloaded. 80 packages would be bundled:
  express → 5.2.1  (66 packages in closure)
  pino → 9.14.0  (13 packages in closure)
  zod → 3.25.76  (1 package in closure)

  Re-run without --dry-run to fetch them:

    packall --file ./package.json --prod --lockfile ./package-lock.json`,
};

/**
 * The same package twice, once unfiltered and once for one platform.
 *
 * These are a pair and only mean anything beside each other: 27 packages against
 * 10 is `esbuild`'s per-platform binaries, which are optional dependencies gated
 * on `os` and `cpu` and are most of what it weighs.
 */
export const everyPlatform: Run = {
	command: "packall esbuild@0.25.12 --dry-run",
	output: `Checking registry…
Resolving 1 spec…
  resolved 27 packages in 1s

Dry run — nothing downloaded. 27 packages would be bundled:
  esbuild → 0.25.12  (27 packages in closure)

  Re-run without --dry-run to fetch them:

    packall esbuild@0.25.12`,
};

export const onePlatform: Run = {
	command: "packall esbuild@0.25.12 --platform linux --dry-run",
	output: `Checking registry…
Resolving 1 spec…
  resolved 10 packages in 1s

Dry run — nothing downloaded. 10 packages would be bundled:
  esbuild → 0.25.12  (10 packages in closure)

  Re-run without --dry-run to fetch them:

    packall esbuild@0.25.12 --platform linux`,
};
