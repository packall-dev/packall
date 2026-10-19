---
"@packall/core": minor
---

**Breaking: a package's key names its ecosystem,** as in `npm:react@18.2.0`.
`packageKey(ecosystem, name, version)` takes the ecosystem's id first, and the keys in
`RootResolution.closure` and `closures`, `BundleResult.unverified`, `indexPackages` and the `sizes`
passed to `buildManifest` all carry it. A key is an identity and is not meant to be parsed.

`ResolveOptions`, and so `BundleOptions`, requires `ecosystems`, the router the run's specs were
parsed with. `defaultResolveOptions` and `defaultBundleOptions` leave it out. `ResolvedPackage` and
`RootResolution` gain `ecosystem`, and a per-spec `PlannedOutput` gains it too.

What prints follows one rule: a package gets its ecosystem's prefix exactly when that is not the
run's default. `formatPackage(pkg, ecosystems)` applies it. Each ecosystem writes its own name and
version through `Ecosystem.formatPackage`, which a custom ecosystem implements. Reasons, warnings
and collision messages use this printed form.

Bundles, manifests, and archive and file names are unchanged.
