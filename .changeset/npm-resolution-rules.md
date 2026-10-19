---
"@packall/core": minor
"@packall/npm": minor
---

**Breaking: npm's resolution rules moved from `@packall/core` to `@packall/npm`.** Import these
from `@packall/npm`, where they were exports of `@packall/core`:

- `selectVersions`
- `parseDependencyTarget` and its `DependencyTarget`
- `isIncluded`
- `EdgeKind`, `LockedRootKind` and `DirectOnlyKind`
- `PlatformConstraints`, renamed `NpmConstraints`

`defaultScope` and `DependencyScope` are gone. `NpmEcosystemOptions` and
`defaultNpmEcosystemOptions` in `@packall/npm` replace them, and `includeDev` is npm's `dev`
option. `semver` is a dependency of `@packall/npm` and no longer of `@packall/core`.
