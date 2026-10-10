---
"@packall/core": minor
"@packall/registry-npm": minor
---

A version can publish more than one file. `PackageManifest.dist` is now `dists`, a non-empty
array of `PackageDist`, and each `PackageDist` gains `filename`, the file's name in the registry's
own layout. The npm backend returns exactly one dist per version, under npm's own file name
whatever its tarball URL.

`Registry.Service.download` takes the file to fetch after the manifest, and that `dist` is one of
`manifest.dists`. A custom `Registry` backend returns `dists` from `packument` and takes the extra
argument in `download`. `tarballUrl` in `@packall/registry-npm` takes the dist as its second
argument.

Bundles, manifests and `--json` output are unchanged.
