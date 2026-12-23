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

`defaultScope`, `DependencyScope`, `defaultInputFileOptions` and `IntegrityHash` are gone. Pass
`optional`, `peer`, `platforms` and `dev` to `new NpmEcosystem(options)` instead.
