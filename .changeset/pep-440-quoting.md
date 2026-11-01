---
"@packall/cli-core": patch
---

The command a summary prints to run again quotes an argument holding `<`, `>` or `*`, which a shell
reads as a redirect or a glob. `npmb "react@>=18"` printed without quotes before.
