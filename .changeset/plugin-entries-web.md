---
"@packall/web": patch
---

The npm, PyPI and host guides document `@packall/npm/plugin`, `@packall/pypi/plugin` and running
both ecosystems through `Host.make` without a terminal, and the API reference adds pages for both
`/plugin` subpaths. The host and plugin guides cover locked PyPI runs, production selection
and how the host reports warnings across a replan. The guides and `Setting.path` reference
explain how the host resolves relative paths and handles blank input. The browser filesystem
and npm configuration services load independently of the CLI.
