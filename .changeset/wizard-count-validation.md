---
"@packall/cli": patch
"@packall/npm": patch
"@packall/pypi": patch
"@packall/host": patch
---

`--wizard` validates count and integer prompts before accepting them, showing an inline retry error
when non-numeric input such as a package spec is entered instead of reading embedded digits as a
large count. Bundle commands ask for specs once through `--spec` rather than repeating `Spec count`
at the end, and skip list prompts for specs or repeatable flags already supplied on the command line.
