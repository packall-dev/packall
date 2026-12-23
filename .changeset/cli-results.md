---
"@packall/cli": minor
"@packall/npm": minor
---

**Breaking for scripts: a run prints the path of each artifact it wrote on stdout,** even with
`--quiet`. A command line, input or configuration that cannot start a run exits 2, where an invalid
spec exited 1.

With `--json`, a failed run writes one JSON document as the last line of stderr, with a stable error
`code`. A successful one reports its `outcome`, the `status` of each artifact and the files it kept,
and its input and registry warnings move from stderr into `warnings`.
