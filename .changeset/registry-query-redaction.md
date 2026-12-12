---
"@packall/cli": patch
"@packall/cli-core": patch
"@packall/npm": patch
"@packall/pypi": patch
---

Registry errors and warnings about skipped registries mask each URL's full query and
fragment, even when a value contains spaces. This applies to both text and JSON output.
