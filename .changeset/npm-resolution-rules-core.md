---
"@packall/core": minor
---

**Breaking: a manifest lists edges, and the walk asks the ecosystem.**

The manifest shape:

- `PackageManifest` has `edges` and `metadata` in place of `dependencies`,
  `optionalDependencies`, `peerDependencies`, `peerDependenciesMeta`, `devDependencies`,
  `bundleDependencies`, `os`, `cpu` and `libc`. An `Edge` has `name`, `requirement`, `optional`,
  `label` and `metadata`. The engine reads `optional` to decide whether an edge that cannot be
  resolved stops the run, and prints `label` in a reason. It never reads either `metadata`.
- `PackageManifest` and `Packument` take two type parameters, the edge metadata and then the
  package metadata. `Edge` takes the edge metadata only. Each defaults to `unknown`.
- A custom `Registry` backend returns `edges` and `metadata` from `packument`.

The seam:

- `Ecosystem` takes the same two type parameters as `PackageManifest`. A class that extends it
  implements the eight methods the walk calls: `selectVersions`, `compareVersions`,
  `metadataFiles`, `followsEdge`, `edgeTarget`, `includes`, `platformsOf` and `manifestOptions`. `EdgeTarget` and
  `VersionSelection` are the types they use.
- `InputFileOptions` and `LockedResolveOptions` have no `includeDev`, and `defaultInputFileOptions`
  is gone. An ecosystem decides which of a project's entries to read from its own options.
- `ResolveOptions` and `BundleOptions` have no `scope`. Which edges a run follows and which
  platforms it keeps are options of each ecosystem, set when it is built.
- `Reason`'s edge case has `label`, a string, where it had `kind`.
- `LockedEdge` is an `Edge` with a `version`, and its `requirement` is that version. `LockedRoot`
  is a `LockedEdge` with a `specifier`. Both had `kind`. `LockedTree`, `LockedPackage`,
  `LockedEdge`, `LockedRoot` and `InputFileResult` take the edge metadata as a type parameter.
- `BundleManifest.options` types `layout`, `allVersions`, `includePrerelease` and
  `integrityVerified`. Each ecosystem in the run adds its own keys after `layout`.
- `Resolution.packages` is ordered by ecosystem, then name, then the ecosystem's version order.
- `ecosystemOf(id, ecosystems)` is exported. It returns the ecosystem with that id, or throws.
