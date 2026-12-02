---
"@packall/web": patch
---

"Versions and platforms" has a section on Python interpreters: `--python`, its default, a spec's
marker and what a conflict does. A counted run that fails on a conflict records `conflict` as its
reason. The options reference lists `--python`, and a shared link carries it. The API reference documents the environments an ecosystem resolves for and the members of
`Ecosystem`, `VersionSelection`, `PackageSpec`, `ResolveOptions` and `RootResolution` that carry
them, `resolve`, `VersionConflictError`, `NoMatchingVersionsError.environment` and a backend's
`notes`, and in `@packall/pypi` the interpreters `PypiEcosystem` and `pypiPlugin` resolve for,
`parsePythonTargets`, `PythonTarget`, `PYTHON_VERSIONS` and the `requires-python` a page gives.
