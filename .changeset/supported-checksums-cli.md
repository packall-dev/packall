---
"@packall/cli": patch
"@packall/npm": patch
---

The summary and `--json` now flag a package as unverified when a file of it has no checksum packall
can compute, such as a malformed `integrity`, even with `--no-verify`.
