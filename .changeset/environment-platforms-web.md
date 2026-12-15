---
"@packall/web": patch
---

"Versions and platforms" says which interpreters a PyPI bundle keeps without `--python`, where the
manifest records them, and how `--platform` decides a dependency's marker on the platform. The API
reference documents `Ecosystem.settleEnvironments`, `EnvironmentClosure`, `LeftOutEnvironment`,
`RootResolution.environments` and `leftOut`, `BundleManifest`'s `roots[].environments`, how `resolve` settles a root's environments, the environment `Ecosystem.metadataFiles` takes and the environments
`Ecosystem.manifestOptions` takes, `EcosystemHelp.keepEnvironment` and `TextInput.notes` in `@packall/host/cli`, and in `@packall/pypi` the interpreters and platforms
`PypiEcosystem` resolves for and `pypiPlugin`'s `--python`.
