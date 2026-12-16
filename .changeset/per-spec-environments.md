---
"@packall/cli": patch
"@packall/pypi": patch
"@packall/web": patch
---

When several Python requirements select the same package version, its `per-spec` archive lists
all the interpreters they selected it for in `bundle-manifest.json`. If a requirement selects
different versions for different interpreters, each archive lists only its own interpreters.
