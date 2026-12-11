---
"@packall/core": minor
---

`OutputError` records why it stopped the run as an `OutputProblem`: `exists` when outputs are
already there and nothing allowed replacing them, `name-conflict` when two outputs would share a
name, and `write` otherwise. A run refused for `exists` lists those outputs in `existing`.

`bundlePath` is exported: the path of one file within a bundle, as the manifest records it.

A `dir` or `flat` run leaves alone each file in `skipExisting` and does not report it as an
artifact, as `skipExisting` describes. It used to replace the existing manifest or import guide.
