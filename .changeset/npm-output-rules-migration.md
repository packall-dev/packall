---
"@packall/core": minor
"@packall/npm": minor
---

**Breaking: npm's paths, file names and SRI parsing moved from `@packall/core` to
`@packall/npm`.** Import these from `@packall/npm`, where they were exports of `@packall/core`:

- `packagePath`, `tarballFileName` and `splitName`
- `parseIntegrity`

`IntegrityHash` is gone. `parseIntegrity` returns `DistHash` values, and keeps a hash whose
algorithm the engine cannot compute where it used to drop it.
