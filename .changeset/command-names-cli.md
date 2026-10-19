---
"@packall/cli": minor
---

**Breaking for scripts that run the built file: each command has its own entry file.** `packall`'s
is published as `@packall/cli/bin/packall`, and `@packall/cli/bin` stays and still runs it. The
built file moves from `dist/bin.js` to `dist/bin/packall.js`.
