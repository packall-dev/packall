---
"@packall/cli": minor
"@packall/npm": minor
---

Under `--interactive`, the question about a `--lockfile <path>` no longer says npm installed its
versions. The file is not read until you answer, so the choice now reads "the exact versions it
pins".
