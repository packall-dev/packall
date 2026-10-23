---
"@packall/core": minor
---

**Breaking: the engine reaches a registry through `Registries`, one backend for each ecosystem.**
`plan`, `planLocked`, `bundle`, `bundleLocked`, `bundleResolved`, `resolve`, `resolveLocked` and
`downloadAll` require `Registries` where they required `Registry`. Each package is fetched by the
backend of its own ecosystem, so two ecosystems that publish the same name never answer for each
other. The preflight checks the backend of each ecosystem the specs name, and of the default for a
lockfile.

`layerRegistries` builds `Registries` from one `Registry` layer for each ecosystem, keyed by the
ecosystem's id. Where a program provided `layer()` from `@packall/npm`, it provides:

```ts
layerRegistries({ [NpmEcosystem.id]: layer() });
```
