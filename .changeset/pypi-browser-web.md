---
"@packall/web": patch
---

The runner sends no `user-agent` header. A browser that sends one from a page asks the registry to
allow it first, and neither npm's registry nor PyPI's does, so the request failed. `@packall/pypi`'s
API reference documents `ProjectPage.sizes`, the size the index gives each file.
