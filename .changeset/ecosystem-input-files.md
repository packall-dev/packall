---
"@packall/core": minor
"@packall/npm": minor
---

**Breaking: npm's parsers, resolution rules and paths moved from `@packall/core` to `@packall/npm`.**
Import these from `@packall/npm`:

- `parseInputFile`, `parseLockfile`, `LockfileParseOptions`, `detectLockfile`, `LockfileDetection`,
  `formatByLockfileName`, `lockfileNamesFor` and `LockfileFormat`
- `selectVersions`, `parseDependencyTarget`, `DependencyTarget`, `isIncluded`, `EdgeKind`,
  `LockedRootKind`, `DirectOnlyKind`, and `PlatformConstraints`, renamed `NpmConstraints`
- `packagePath`, `tarballFileName`, `splitName` and `parseIntegrity`

`parseInputFile` now requires its third argument. Pass `{ includeDev: true }` to keep the old default:
`parseInputFile(path, content, { includeDev: true })`.

`defaultScope`, `DependencyScope` and `defaultInputFileOptions` are gone. Pass `optional`, `peer`,
`platforms` and `dev` to `new NpmEcosystem(options)` instead. `new NpmEcosystem({ dev: false })` replaces
`includeDev: false` in the options of `readInputFile`, `resolveLocked`, `planLocked` and `bundleLocked`.

`IntegrityHash` is gone too. `parseIntegrity` returns `DistHash` values, a type `@packall/core` exports,
and now keeps hashes under algorithms the engine cannot compute. A nonempty result no longer means
that the engine can check the file.
