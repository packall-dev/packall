---
"@packall/cli": patch
"@packall/npm": patch
---

The command a run prints to repeat itself now carries the `.npmrc`, tarball host, timeout, retry,
concurrency, layout and prompt flags you passed. It also quotes version ranges, so that no shell
reads `<`, `>` or `^` as its own syntax.
