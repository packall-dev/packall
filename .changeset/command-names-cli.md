---
"@packall/cli": minor
---

**Breaking for scripts that run the built file.** `packall`'s moved from `dist/bin.js` to
`dist/bin/packall.js`. Its import path is `@packall/cli/bin/packall`, and `@packall/cli/bin` still
works.
