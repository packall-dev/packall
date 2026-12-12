---
"@packall/core": minor
---

`OutputError` records why it stopped the run as an `OutputProblem`: `exists` when outputs are
already there and nothing allowed replacing them, `name-conflict` when two outputs would share a
name, and `write` otherwise. A run refused for `exists` lists those outputs in `existing`.

`bundlePath` is exported: the path of one file within a bundle, as the manifest records it.

For `dir` and `flat`, listing `bundle-manifest.json` in `skipExisting` skips the entire bundle
before downloads or writes. Both `outputEntries` and the artifact list are empty. Listing
only `IMPORT.md` preserves the guide while the rest of the bundle is written.
