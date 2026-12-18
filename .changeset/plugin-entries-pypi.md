---
"@packall/pypi": minor
---

`@packall/pypi/plugin` exports `pypiPlugin`, a browser-safe `@packall/plugin` engine plugin for
`@packall/host`, and its reusable scoped settings preset `pypiSettings` (`indexes`, `python` and
`sdist`). Pass the parsed lock from `PypiEcosystem.readInputFile` to the host to apply
`requires-python` and the hashes pinned in a requirements lock. The host warns when no
supported interpreter matches and skips `uv.lock` development groups in production runs.

The command's own `pypiPlugin` is exported from `@packall/pypi/command`, with `pypibCommand`.
