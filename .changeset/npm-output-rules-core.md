---
"@packall/core": minor
---

**Breaking: a dist lists its checksums as `hashes`, and the ecosystem lays out its own files.**

Checksums:

- `PackageDist` has `hashes` in place of `integrity` and `shasum`. A `DistHash` is an `algorithm`,
  a `digest` and the digest's `encoding`, which is `HashEncoding.Base64` or `HashEncoding.Hex`.
- `verifyIntegrity(data, hashes)` takes the hashes where it took a dist. It checks the strongest
  hash it can compute, the first of them on a tie. A hex digest matches in either case.
- A custom `Registry` backend returns `hashes` on each dist, and lists only the ones a download
  should be checked against. An empty list reports the file as unverified.

Paths and names:

- An `Ecosystem` implements five methods that lay out a bundle. `treePath` places a file in a
  registry-shaped tree, `flatFileName` names it in `flat` layout, and `fileSafeName` names a root
  for its `per-spec` archive. `importGuide` returns the ecosystem's `ImportGuideSection`, and
  `manifestEntry` returns what the ecosystem records about a file in a bundle's manifest.
- `perSpecArchiveName(root, ecosystems)` takes the root's `ecosystem`, `name` and `version` and the
  run's ecosystems. It was `perSpecArchiveName(name, version)`.
- `importGuide({ sections, createdAt, toolVersion })` puts a title and a provenance line around
  the sections it is given. It took `packageCount` and `layout` and wrote npm's text itself.
- Each v2 `ManifestEntry` groups a package's files in `files`. Each `ManifestFile` has
  `filename`, `path`, `url` and optional `bytes`. The URL omits the user name and password.
  Ecosystem fields such as `integrity` and `shasum` read as `unknown`.
