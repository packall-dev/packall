---
"@packall/npm": minor
---

- `new NpmEcosystem(options)` takes `optional`, `peer`, `dev` and `platforms`. Each is optional,
  and the defaults follow every edge on every platform. `dev` says whether reading a
  `package.json` or a lockfile includes the project's `devDependencies`, as `includeDev` did in
  `@packall/core`. `parseInputFile` takes `includeDev` in `NpmInputFileOptions`.
- `NpmEcosystem` implements the eight methods the walk calls. Its `manifestOptions` writes
  `optionalDependencies`, `peerDependencies` and `platforms`, the keys a bundle manifest already
  had, typed `NpmManifestOptions`. Its `readInputFile` returns `InputFileResult<NpmEdgeMetadata>`,
  so a lockfile's edges come back typed with their kind. `platformsOf` names no platform when the
  `optional` option is off, because npm narrows by platform along optional edges only.
- `parsePackument` returns `edges` labelled `prod`, `optional` and `peer`, and puts `os`, `cpu`
  and `libc` in `metadata`. A peer that `peerDependenciesMeta` marks optional is not an edge.
  Each edge carries its kind as `metadata`, typed `NpmEdgeMetadata`, and npm's rules read that
  and not the label. `NpmManifest` names the manifest type.
- `make` returns `NpmRegistryService`, a `Registry.Service` whose `packument(name, registry)`
  returns `NpmPackument`, so a packument from the backend goes to `NpmEcosystem` with its types
  intact.
- `compareVersions` is exported.
- `selectVersions` takes `maxVersions` as given. The engine passes a positive integer or nothing,
  so call it the same way: it no longer reads zero or a negative number as "no limit".
