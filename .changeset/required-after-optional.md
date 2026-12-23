---
"@packall/cli": patch
"@packall/core": patch
"@packall/npm": patch
---

A required dependency is no longer left out when an optional dependency on the same name and range
was skipped first. One that cannot be resolved now fails the run.
