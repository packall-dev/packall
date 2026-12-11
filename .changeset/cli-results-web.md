---
"@packall/web": patch
---

The JSON output reference documents the failure document, its codes and the new run results, and
the CLI reference says which runs exit `0`. In `/run`, a command line the parser refuses exits `1`,
as the installed commands do, and writes the failure document under `--json`. The API reference
documents `describeFailure`, `failureDocument`, `ErrorCode`, `layerPresenter`, `jsonRequested`,
`RunOutputs`, `ArtifactStatus`, `Outcome`, `SkipReason`, `redactText` and `OutputProblem`.
