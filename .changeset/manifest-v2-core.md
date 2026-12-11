---
"@packall/core": minor
---

**Breaking: `bundle-manifest.json` is version 2 for every bundle.** `MANIFEST_VERSION` is `2`.

- `packages` has one `ManifestEntry` for each package: its `ecosystem`, `name`, `version` and
  `reasons`, and its `files`. Each `ManifestFile` records the file's `filename`, its `path` in
  the bundle, its advertised `url` (v1's `tarball`), the fields its ecosystem's `manifestEntry`
  writes, and its `bytes`. `totals.packages` and a root's `packageCount` count packages, as before.
- `registry` is now `registries`, keyed by ecosystem id: `{ "npm": { "url": "…" } }`. Each names
  the first registry on the list of that ecosystem's first root. A package that another registry
  answered for, through a scoped registry or `registryFallback`, names it in its own `registry`.
- `options.platformThreshold` records the size threshold the bundle was measured against as
  `{ mb, given }`.
- Registry and file URLs in the manifest carry no user name or password.
- The engine writes a file's `filename`, `path`, `url` and `bytes`. An ecosystem's
  `manifestEntry` can no longer replace them.

`buildManifest` takes `registries`, a map from ecosystem id to URL, in place of `registry`.
`packageFiles` returns each package's files as a bundle's manifest records them, and
`BundleResult.sizes` holds the bytes on disk of each package's files after a run that downloads
them.
