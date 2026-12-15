---
"@packall/pypi": minor
---

`@packall/pypi/plugin` exports `pypiPlugin`, a browser-safe `@packall/plugin` engine plugin for
`@packall/host`, and its reusable scoped settings preset `pypiSettings` (`indexes`, `python` and
`sdist`). Pass the parsed lock from `PypiEcosystem.readInputFile` to the host to apply
`requires-python` and the hashes pinned in a requirements lock.

`@packall/pypi/command` preserves its existing exports (`pypiPlugin` and `pypibCommand`).
