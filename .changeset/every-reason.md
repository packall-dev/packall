---
"@packall/cli": patch
"@packall/core": patch
"@packall/npm": patch
---

`reasons` in `bundle-manifest.json` lists every dependency that brought a package in. It could leave
out one found deeper in the tree than another with the same name and range.
