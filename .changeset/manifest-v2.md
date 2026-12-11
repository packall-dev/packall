---
"@packall/cli": minor
"@packall/npm": minor
"@packall/pypi": minor
---

**Breaking: the `bundle-manifest.json` that `packall`, `npmb` and `pypib` write is version 2.** It
has one entry for each package, listing its files, and `registries` keyed by ecosystem in place of
`registry`. A package another registry answered for names that registry. A PyPI wheel's entry
records its tags. `options.platformThreshold` records the size threshold for platform-specific
files as `{ mb, source }`, where `source` says whether the run set it. Registry and file URLs in
the manifest carry no user name or password, and one that cannot be parsed is written as
`<redacted>`.

`--json` gains `ecosystem` on each root and package, and each package's `files`, as the manifest
records them, URLs included. A dry run leaves out their `bytes`. Every other field is unchanged.
