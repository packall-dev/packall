---
"@packall/core": minor
---

**Breaking: `PackageManifest` describes a package of any ecosystem.**

- `dists`, a non-empty list, replaces `dist`. Each file has a `filename`, and `hashes` in place of
  `integrity` and `shasum`.
- `edges` replaces the dependency fields, and `metadata` holds what only the ecosystem reads, such as
  `os` and `cpu`. A dependency reason has a `label` in place of `kind`.
- `LockedEdge` and `LockedRoot`, in a `LockedTree` you build yourself, have `requirement`, `optional`,
  `label` and `metadata` in place of `kind`.
- `verifyIntegrity(data, hashes)` takes the hashes in place of a dist.

`BundleResult.unverified` now includes a package when any of its files has no checksum the engine
can compute, even with `verifyIntegrity` off. `unverifiedFiles` counts those files.
