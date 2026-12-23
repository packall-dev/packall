---
"@packall/cli": minor
---

`packall` warns once when a run uses an experimental feature, such as PyPI, that `--experimental`
does not name. `--experimental-policy deny` refuses the run instead, with exit code 2.
`--experimental-strict` fails on a name that is not experimental in this version.
