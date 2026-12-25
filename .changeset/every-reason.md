---
"@packall/cli": patch
"@packall/core": patch
"@packall/npm": patch
---

`reasons` in `bundle-manifest.json` lists every dependency that brought a package in. It could leave
out a dependency when another had already asked for the same name and range.
