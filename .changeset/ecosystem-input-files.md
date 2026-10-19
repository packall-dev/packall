---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
---

**Breaking for library consumers: the default ecosystem reads `--file`, and npm's file readers
moved from `@packall/core` to `@packall/npm`.** The `packall` and `npmb` commands take the
same flags and read the same files. Their output changes in one `--interactive` question, described
at the end.

Import these from `@packall/npm`, where they were exports of `@packall/core`:

- `parseInputFile`
- `parseLockfile` and its `LockfileParseOptions`
- `detectLockfile` and its `LockfileDetection`
- `formatByLockfileName` and `lockfileNamesFor`
- `LockfileFormat`

In `@packall/core`:

- `Ecosystem` has two new abstract members, so a class that extends it must add both.
  `readInputFile(filePath, content, options)` reads a file's content and returns a `Result`.
  `lockfiles` lists the lockfile names the ecosystem reads, each with the `--lockfile` value that
  asks for it, as the new `LockfileName` type.
- `readInputFile` takes the ecosystem router as its second argument and requires its options,
  `readInputFile(filePath, ecosystems, options)`, and hands the content to `ecosystems.default`.
  It tries no other ecosystem.
- `LockedTree.format` is a `string`: the name its ecosystem gives the tool that wrote the file.
- `lockedKey` is exported. It builds a key of `LockedTree.packages`.
- `yaml` is no longer a dependency.

In `@packall/npm`, `NpmEcosystem` implements `readInputFile` and `lockfiles`. It reads a
`package.json`, `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml` or `bun.lock`, as
`@packall/core` did. `yaml` is now a dependency of this package.

In `@packall/cli-core`, `parseLockfilePolicy(value, ecosystem)` and
`lockfileCandidates(policy, directory, path, ecosystem)` take the ecosystem whose lockfiles they
look for. The `format` of a `LockfilePolicy` and of a `LockfileCandidate` is a `string`, and a
candidate for a path given to `--lockfile` has none.

Under `--interactive`, the question about a `--lockfile <path>` no longer says npm installed its
versions. The file is not read until you answer, so the choice now reads "the exact versions it
pins".
