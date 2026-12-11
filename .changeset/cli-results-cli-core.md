---
"@packall/cli-core": minor
---

A failed run under `--json` writes `failureDocument` as the last line of stderr in place of the
prose error. `describeFailure` maps an error to an `ErrorCode`, a redacted message and an
allow-listed context. `layerPresenter` writes the same document for a command line the parser
refuses when it asks for `--json`, as `jsonRequested` reads the arguments. `main` provides it.

`toJson` takes the `RunOutputs` a run produced and writes `outcome`, each artifact's
`ArtifactStatus`, `kept` and `skippedSpecs`. `toText` takes them as `outputs`. `redactText`
redacts every URL in a sentence.
