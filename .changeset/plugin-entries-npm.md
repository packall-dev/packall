---
"@packall/npm": minor
---

`@packall/npm/plugin` exports `npmPlugin`, a browser-safe `@packall/plugin` engine plugin for
`@packall/host`, its reusable scoped settings preset `npmSettings` (`optional`, `peer`,
`registries`, `npmrc` and `rewriteTarballHost`), and `Npmrc`.

`Npmrc` and `LoadedNpmrc` are also exported from `@packall/npm`, so hosts and browser services
can provide `.npmrc` loading without importing `@packall/npm/command`. `@packall/npm/command`
preserves its existing exports (`npmPlugin`, `npmDescriptors`, `Npmrc` and `npmbCommand`).
