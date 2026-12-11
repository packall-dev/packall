---
"@packall/cli": minor
"@packall/npm": minor
"@packall/pypi": minor
---

**Breaking: the `bundle-manifest.json` that `packall`, `npmb` and `pypib` write is version 2.** It
has one entry for each package, listing its files, and `registries` keyed by ecosystem in place of
`registry`. A package another registry answered for names that registry. A PyPI wheel's entry
records its tags.

`--json` gains `ecosystem` on each root and package, and each package's `files`, as the manifest
records them. A dry run leaves out their `bytes`. Every other field is unchanged.
