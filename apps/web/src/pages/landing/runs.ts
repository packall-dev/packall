/** A run recorded against the real registry. Record it again rather than edit it. */
export type Run = {
	/** The command as typed, without the shell's prompt. */
	readonly command: string;
	readonly output: string;
};

/** One package and the two dependencies it brings. */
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

/** A project pinned by the lockfile beside it. */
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
 * The same package bundled for every platform and for one. `esbuild` ships each platform's binary
 * as an optional dependency gated on `os` and `cpu`.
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
