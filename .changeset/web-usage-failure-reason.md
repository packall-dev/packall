---
"@packall/web": patch
---

The runner's usage counts now say why a run failed, as one word from a fixed list such as `auth`, `not-found` or `unreachable`, with `unknown` when the failure names no kind. They also say whether the run read an attached file and whether a download was separate files or one ZIP. Error messages, file names and paths are never sent. The privacy page lists each new value.
