---
"@packall/core": patch
---

`Ecosystem.bundledFiles` says which files of a version a bundle holds, given the environments the
version was resolved in, which `ResolvedPackage.environments` now records. By default every file.
The engine keeps each package's `manifest.dists` to the files it returns, and when it keeps none of
a package's files, bundles them all with a warning. `PlatformFilter`'s `Targets` holds the values the
shared vocabulary has no word for under `raw`, which `platformTargets` takes as its second argument
and `formatPlatformFilter` writes after the targets.
