---
"@packall/cli": minor
"@packall/core": minor
"@packall/registry-npm": minor
---

**Breaking for library consumers: npm's output rules moved from `@packall/core` to
`@packall/registry-npm`, and a dist lists its checksums as `hashes`.** The `packall` and `npmb`
commands take the same flags and write the same bundles, manifests and import guides. Three
messages are reworded, and an `integrity` the engine cannot check is reported differently.

Messages:

- A package with no checksum is warned about with the reason
  `no checksum supplied for verification`. It was `registry advertised no integrity or shasum`.
- The `flat` file-name collision error ends "Use --layout dir to preserve registry paths."
- The `per-spec` archive-name collision error names the two specs and the fix. Both errors no
  longer describe how a scope is flattened.

An `integrity` that holds no hash the engine can check:

- With no well-formed token, such as `notahash`, `sha512-` or only spaces, the package warns
  with the no-checksum reason and is listed in `unverified`, in the summary and in `--json`. The
  reason was `no supported algorithm in "notahash"`, and the package was not listed. `shasum` is
  still not used in its place.
- With only unsupported tokens, the reason quotes the tokens that parsed, single-spaced and with
  the algorithm name in lower case. `  MD5-abc  ` and `md5-abc notahash` both read
  `no supported algorithm in "md5-abc"`. It quoted the string as published.

The file is downloaded and written in every one of these cases, as it was. The manifest records
`integrity` and `shasum` as published, and `--json` prints `integrity` as published.

Import these from `@packall/registry-npm`, where they were exports of `@packall/core`:

- `packagePath`, `tarballFileName` and `splitName`
- `parseIntegrity`

`IntegrityHash` is gone. `parseIntegrity` returns `DistHash` values, and keeps a hash whose
algorithm the engine cannot compute where it used to drop it.

Checksums, in `@packall/core`:

- `PackageDist` has `hashes` in place of `integrity` and `shasum`. A `DistHash` is an `algorithm`,
  a `digest` and the digest's `encoding`, which is `HashEncoding.Base64` or `HashEncoding.Hex`.
- `verifyIntegrity(data, hashes)` takes the hashes where it took a dist. It checks the strongest
  hash it can compute, the first of them on a tie. A hex digest matches in either case.
- A custom `Registry` backend returns `hashes` on each dist, and lists only the ones a download
  should be checked against. An empty list reports the file as unverified.

Paths and names, in `@packall/core`:

- An `Ecosystem` answers five more methods. `treePath` places a file in a registry-shaped tree,
  `flatFileName` names it in `flat` layout, and `fileSafeName` names a root for its `per-spec`
  archive. `importGuide` returns the ecosystem's `ImportGuideSection`, and `manifestEntry` returns
  what the ecosystem records about a file in a bundle's manifest.
- `perSpecArchiveName(root, ecosystems)` takes the root's `ecosystem`, `name` and `version` and the
  run's ecosystems. It was `perSpecArchiveName(name, version)`.
- `importGuide({ sections, createdAt, toolVersion })` puts a title and a provenance line around
  the sections it is given. It took `packageCount` and `layout` and wrote npm's text itself.
- `ManifestEntry` types `name`, `version`, `path`, `tarball`, `bytes` and `reasons`. Each ecosystem
  adds its own keys after `tarball`, so `integrity` and `shasum` read as `unknown`.

In `@packall/registry-npm`:

- `NpmEcosystem` answers the five methods with the paths, names and guide text a bundle already
  had. Its `manifestEntry` writes `integrity` and `shasum`, typed `NpmManifestEntry`.
- `parsePackument` returns `NpmDist` values. An `NpmDist` keeps `integrity` and `shasum` as the
  packument published them, and lists in `hashes` every hash in `integrity`, or `shasum` when
  there is no `integrity`. `distHashes` is that rule on its own.
