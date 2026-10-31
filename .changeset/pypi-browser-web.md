---
"@packall/web": patch
---

The runner sends no `user-agent` header. A browser that sends one from a page has to ask the
registry to allow it first, and neither npm's registry nor PyPI's allows it. `@packall/pypi`'s
API reference documents `ProjectPage.sizes`, the size the index gives each file. `@packall/core`'s API reference documents
`USER_AGENT`.
