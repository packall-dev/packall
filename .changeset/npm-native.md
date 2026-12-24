---
"@packall/npm-native": minor
---

**New package: `@packall/npm-native`, an experimental packall plugin that pins npm dependencies with
an installed npm, pnpm, Bun or UPM.** It bundles the original registry archives at the versions the
manager selects, or at those an existing lockfile pins.

Register `npmNativePlugin` with `@packall/host`, and provide `layerManagerRunner` from
`@packall/npm-native/node` to run a manager. The package requires Node
`^22.22.2 || ^24.15 || >=26` and `effect@~4.1.2` as a peer.
