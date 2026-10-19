---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
---

**Breaking for library consumers: npm's resolution rules moved from `@packall/core` to
`@packall/npm`, and a manifest lists edges.** The `packall` and `npmb` commands take the
same flags and write the same bundles, manifests and `--json` output.

Import these from `@packall/npm`, where they were exports of `@packall/core`:

- `selectVersions`
- `parseDependencyTarget` and its `DependencyTarget`
- `isIncluded`
- `EdgeKind`, `LockedRootKind` and `DirectOnlyKind`
- `PlatformConstraints`, renamed `NpmConstraints`

`defaultScope` and `DependencyScope` are gone. `NpmEcosystemOptions` and
`defaultNpmEcosystemOptions` in `@packall/npm` replace them.

The manifest shape, in `@packall/core`:

- `PackageManifest` has `edges` and `metadata` in place of `dependencies`,
  `optionalDependencies`, `peerDependencies`, `peerDependenciesMeta`, `devDependencies`,
  `bundleDependencies`, `os`, `cpu` and `libc`. An `Edge` has `name`, `requirement`, `optional`,
  `label` and `metadata`. The engine reads `optional` to decide whether an edge that cannot be
  resolved stops the run, and prints `label` in a reason. It never reads either `metadata`.
- `PackageManifest`, `Packument` and `Edge` take type parameters for the two kinds of metadata,
  the edge's first. Both default to `unknown`.
- A custom `Registry` backend returns `edges` and `metadata` from `packument`.

The seam, in `@packall/core`:

- `Ecosystem` takes the same two type parameters. A class that extends it implements the seven
  methods the walk calls: `selectVersions`, `compareVersions`, `followsEdge`, `edgeTarget`,
  `includes`, `platformsOf` and `manifestOptions`. `EdgeTarget` and `VersionSelection` are the types
  they use.
- `InputFileOptions` and `LockedResolveOptions` have no `includeDev`, and `defaultInputFileOptions`
  is gone. An ecosystem decides which of a project's entries to read from its own options, and
  npm's is `dev`.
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
- `semver` is no longer a dependency.

In `@packall/npm`:

- `new NpmEcosystem(options)` takes `optional`, `peer`, `dev` and `platforms`. Each is optional,
  and the defaults follow every edge on every platform. `dev` says what `includeDev` said in
  `@packall/core`: whether reading a `package.json` or a lockfile includes the project's
  `devDependencies`. `parseInputFile` takes `includeDev` in `NpmInputFileOptions`.
- `NpmEcosystem` implements the seven methods for npm. Its `manifestOptions` writes
  `optionalDependencies`, `peerDependencies` and `platforms`, the keys a bundle manifest already
  had, typed `NpmManifestOptions`. Its `readInputFile` returns `InputFileResult<NpmEdgeMetadata>`,
  so a lockfile's edges come back typed with their kind.
- `parsePackument` returns `edges` labelled `prod`, `optional` and `peer`, and puts `os`, `cpu`
  and `libc` in `metadata`. A peer that `peerDependenciesMeta` marks optional is not an edge.
  Each edge carries its kind as `metadata`, typed `NpmEdgeMetadata`, and npm's rules read that
  and not the label. `NpmManifest` names the manifest type.
- `make` returns `NpmRegistryService`, a `Registry.Service` whose `packument(name, registry)`
  returns `NpmPackument`, so a packument from the backend goes to `NpmEcosystem` with its types
  intact.
- `compareVersions` is exported.
- `semver` is now a dependency of this package.
- `selectVersions` takes `maxVersions` as given. The engine passes a positive integer or nothing,
  so call it the same way: it no longer reads zero or a negative number as "no limit".

In `@packall/cli-core`, `availablePlatforms(resolution, ecosystems)` and
`choosePlatforms(resolution, config, current, ecosystems, interactive)` take the run's ecosystems,
which name the platforms each package is published for. `choosePlatforms` no longer reads
`--optional`. It asks when the ecosystems name at least two platforms, and
`NpmEcosystem.platformsOf` names none when the `optional` option is off, because npm narrows by
platform along optional edges only. So `--interactive --no-optional` still does not ask.
