---
"@packall/npm": minor
---

- `NpmEcosystem` implements the five methods that lay out a bundle, with the paths, names and
  guide text a bundle already had. Its `manifestEntry` writes `integrity` and `shasum`, typed
  `NpmManifestEntry`.
- `parsePackument` returns `NpmDist` values. An `NpmDist` keeps `integrity` and `shasum` as the
  packument published them, and lists in `hashes` every hash in `integrity`, or `shasum` when
  there is no `integrity`. `distHashes` is that rule on its own.
