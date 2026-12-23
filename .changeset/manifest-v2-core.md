---
"@packall/core": minor
---

**Breaking: `bundle-manifest.json` is version 2.** Each `ManifestEntry` lists its `files`, which hold the
`path`, `url`, `bytes` and checksums that version 1 kept on the package. `registries`, keyed by
ecosystem id, replaces `registry`, in the manifest and in `buildManifest`'s input. `buildManifest`'s
`sizes` holds a list of byte counts for each package.

URLs carry no user name or password, but a token in a URL's path or query string stays, so check a
manifest before you share it.
