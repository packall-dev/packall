---
"@packall/npm": patch
"@packall/cli": patch
---

An `optionalDependencies` entry overrides the same key in `dependencies`, including npm aliases.
A stale optional lockfile entry can no longer hide a missing package required by the manifest.
