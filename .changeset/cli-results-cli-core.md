---
"@packall/host": minor
---

A failed run under `--json` writes `failureDocument` as the last line of stderr in place of the
prose error. `describeFailure` maps an error to an `ErrorCode`, a redacted message and an
allow-listed context. `layerPresenter` writes the same document for a command line the parser
refuses when it asks for `--json`, as `jsonRequested` reads the arguments. `runCommand` provides it.

`exitCodeOf` gives the `ExitCode` a failed run ends with: `2` for a command line the parser
refuses, a `ConfigError`, an `InputError`, an `InvalidSpecError`, an
`ExperimentalNotEnabledError` and an `UnknownExperimentalError`, `1` for anything else, and `0`
for the help. The command's handler and `main` exit with it. A run cancelled at a question is
interrupted rather than failed, so `exitCodeOf` never sees it: under `main` it exits `130`,
`ExitCode.Interrupted`. A run that writes its bundle writes each created
or replaced artifact's path to stdout through `Tty.writeOut`. `collectInput` takes `warn`, which
receives each warning an input file or lockfile raises in place of printing it.

`toJson` takes the `RunOutputs` a run produced and writes `outcome`, each artifact's
`ArtifactStatus`, `kept` and `skippedSpecs`. `toText` takes them as `outputs`. `redactText`
redacts URLs in a sentence. `redactCredentials` also masks a registry URL's query and fragment.
When a file flag such as `--npmrc` rejects a URL, both text and JSON diagnostics omit the URL
and its normalized path.
