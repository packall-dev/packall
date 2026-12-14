---
"@packall/web": patch
---

The npm, PyPI and host guides document `@packall/npm/plugin`, `@packall/pypi/plugin` and running
both ecosystems through `Host.make` without a terminal, and the API reference adds pages for both
`/plugin` subpaths. The browser runner services now import `Npmrc` from `@packall/npm` instead of
`@packall/npm/command`.
