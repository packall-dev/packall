---
"@packall/cli": minor
"@packall/npm": minor
---

**Breaking: `bundle-manifest.json` is version 2.** Each package lists its `files`, which hold the
path, URL, size and checksums that version 1 kept on the package. `registries`, keyed by ecosystem,
replaces `registry`. URLs carry no user name or password.

`--json` gains `ecosystem` on each root and package, and `files` on each package.
