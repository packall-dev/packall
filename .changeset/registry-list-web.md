---
"@packall/web": patch
---

The options reference lists `--registry` as a repeatable flag with its new entries, and the new
`--registry-fallback`. The runner's form takes several registries, and a shared link carries
neither flag.

[Private registries](https://packall.vercel.app/docs/guides/private-registries) has a new section,
"More than one registry". It covers the three kinds of entry, the order a package's registries are
asked in, `--registry-fallback` and the risk it carries, and the warning for an entry that can
never be asked. The guide now says that a bare `--registry` replaces the default registry only.

[Troubleshooting](https://packall.vercel.app/docs/troubleshooting) gains an entry for a scoped
package that `--registry` did not move, and says why a "no published version" error can name a
registry.

The API reference documents `Registry.Service.candidates`, `ResolvedPackage.registry`,
`ResolveOptions.registryFallback`, `RegistryEntry` and the functions that read and order entries,
`BackendRun` and `redactCredentials`.
