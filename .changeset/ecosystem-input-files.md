---
"@packall/core": minor
"@packall/npm": minor
---

**Breaking: npm's `package.json` and lockfile readers moved from `@packall/core` to
`@packall/npm`.** Import these from `@packall/npm`, where they were exports of `@packall/core`:

- `parseInputFile`
- `parseLockfile` and its `LockfileParseOptions`
- `detectLockfile` and its `LockfileDetection`
- `formatByLockfileName` and `lockfileNamesFor`
- `LockfileFormat`

`yaml` is a dependency of `@packall/npm` and no longer of `@packall/core`.
