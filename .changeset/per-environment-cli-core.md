---
"@packall/host": patch
---

The `describe` callback passed to `definePlugin` can return `notes` alongside its warnings.
The command prints these notes before bundling and omits them under `--quiet` and `--json`.
