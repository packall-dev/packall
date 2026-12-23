---
"@packall/cli": patch
"@packall/npm": patch
"@packall/web": patch
---

Bundling stops before writing any output if two files would share a destination or a path could
escape the bundle, even with `--force`.
