---
"@packall/web": patch
---

"Versions and platforms" has a section on Python sdists: when a bundle holds one, the warning
that names its build requirements, and `--no-sdist`. The PyPI overview says the same in brief.
The options reference lists `--no-sdist`, and a shared runner link carries it. The browser runner
reports `FilesMissingError` as an input failure. The API reference documents
`Ecosystem.builtFiles`, `builtFileWarning`, `filesMissing`, `BuiltFile`, `BuildRequirements`,
`Registry.Service.buildRequirements`, `FilesMissingError` and `PypiEcosystemOptions.sdist`, and
that a lockfile's package is resolved in each environment whose edges reach it.
