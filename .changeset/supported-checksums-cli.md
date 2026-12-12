---
"@packall/cli": patch
"@packall/npm": patch
"@packall/pypi": patch
---

The summary and `--json` now flag packages with a file that has only unsupported checksums,
even with `--no-verify`. A package appears once in `unverified`, with the affected file count
if it has multiple files.
