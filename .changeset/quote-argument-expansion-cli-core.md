---
"@packall/host": patch
---

`flagArguments` returns unquoted arguments for `equivalentCommand`, which returns an empty
string when a command needs shell-specific quoting. `quoteArgument` quotes one Bash word.
