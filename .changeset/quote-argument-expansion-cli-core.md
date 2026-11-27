---
"@packall/cli-core": patch
---

The equivalent command printed after a run puts an argument holding `$` or a backtick in single
quotes, so pasting it into bash or PowerShell no longer expands it. A registry URL such as
`https://npm.example/$team/` used to paste as `https://npm.example//`.
