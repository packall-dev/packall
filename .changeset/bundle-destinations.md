---
"@packall/cli": patch
"@packall/npm": patch
"@packall/pypi": patch
"@packall/web": patch
---

Bundling stops before writing any output if two files would share a destination or a path could
escape the bundle. This applies even with `--force`. Separate per-spec archives can still contain
different files at the same relative path.
