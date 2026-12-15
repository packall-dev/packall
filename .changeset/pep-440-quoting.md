---
"@packall/cli": patch
"@packall/host": patch
"@packall/npm": patch
---

The command a summary prints to run again quotes an argument holding `<`, `>` or `*`, which a shell
reads as a redirect or a glob. `npmb react@>=18` printed without quotes would write a file named
`=18` when pasted.
