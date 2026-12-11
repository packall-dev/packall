---
"@packall/web": patch
---

The JSON output reference documents the failure document, its codes and the new run results, and
the CLI reference documents the paths a run prints on stdout and the exit codes `0`, `1`, `2` and
`130`. In `/run`, a command line the parser refuses exits `2`, as the installed commands do, and
writes the failure document under `--json`. The API reference documents `describeFailure`,
`failureDocument`, `ErrorCode`, `ExitCode`, `exitCodeOf`, `layerPresenter`, `jsonRequested`,
`RunOutputs`, `ArtifactStatus`, `Outcome`, `SkipReason`, `redactText`, `OutputProblem` and
`bundlePath`.
