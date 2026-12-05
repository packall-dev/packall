---
"@packall/web": patch
---

"Versions and platforms" explains the size threshold and its table, "Running in CI" shows
`--platform-threshold` as a limit `--yes` keeps, and the JSON reference lists `platformFiles`.
A share link carries `--platform-threshold`. The browser runner counts each npm platform package
at its upper bound, since a page cannot read the registry's size. The API reference documents, among others,
`PlatformFiles`, `PlatformBytes`, `PlatformThresholdError`, `BundleOptions.platformThreshold`,
`Ecosystem.filePlatforms` and `sizeBound`, `PackageDist.size`, `Registry.Service.size`,
`NpmRegistryOptions.probeSizes`, `PypiEcosystem.filePlatforms`, `EcosystemHelp.narrowEnvironments`
and `Transport.Service.readsEveryHeader`.
