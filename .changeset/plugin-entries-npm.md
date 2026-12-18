---
"@packall/npm": minor
---

`@packall/npm/plugin` exports `npmPlugin`, a browser-safe `@packall/plugin` engine plugin for
`@packall/host`, its reusable scoped settings preset `npmSettings` (`optional`, `peer`,
`registries`, `npmrc` and `rewriteTarballHost`), and `Npmrc`. The host resolves relative `npmrc`
paths from the declaring config file or from `cwd` for CLI overrides. If npm cannot read a configured
`cafile`, the plugin warns that it will use the system trust store.

`Npmrc` and `LoadedNpmrc` are also exported from `@packall/npm`, so hosts and browser services
can provide `.npmrc` loading without importing `@packall/npm/command`. The command's
own `npmPlugin` is exported from `@packall/npm/command`, with `npmDescriptors`, `Npmrc` and `npmbCommand`.
