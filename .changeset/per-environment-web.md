---
"@packall/web": patch
---

"Versions and platforms" has a section on Python interpreters: `--python`, which interpreters a
PyPI bundle keeps without it, a spec's marker, how `--platform` decides a dependency's marker and
what a conflict does. It also says where the manifest records the interpreters. A counted run that
fails on a conflict records `conflict` as its reason. The options reference lists `--python`, and
a shared link carries it. The API reference documents the environments an ecosystem resolves for,
how `resolve` settles a root's environments, `VersionConflictError`, and in `@packall/pypi` the
interpreters and platforms `PypiEcosystem` and `pypiPlugin` resolve for.
