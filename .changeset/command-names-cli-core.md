---
"@packall/host": minor
---

`Config` and `CommandEcho` each gain an optional `program`, the command a run was started as. Help,
errors and the command a run prints to reproduce itself use its name. A value without one is a
`packall` run, as before. `Program` is the type of `Config.program`. Each command supplies its name
and version through `BundleCommandInput`.
