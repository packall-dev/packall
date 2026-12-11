---
"@packall/core": minor
---

An ecosystem can warn about the files a bundle holds that are built where they install, and fail
a version whose kept files leave an environment without one that installs there.

- `Ecosystem.builtFiles(manifest, environments)` names each kept file that is built where it
  installs, as a `BuiltFile` with the environments it is bundled for. The engine asks the
  backend's optional `Registry.Service.buildRequirements(manifest, dist, registry)` what building
  each needs, as `BuildRequirements`: `{ _tag: "Read", requirements }`, or
  `{ _tag: "Unknown", reason }`. It warns in the words of `Ecosystem.builtFileWarning`. A backend
  without the operation, or one that fails, leaves the requirements unknown, and the warning says
  why. By default no file is built, so npm warns about none.
- `Ecosystem.filesMissing(manifest, environments)` says why the files `bundledFiles` keeps leave
  a version short of an environment, and the run fails with `FilesMissingError`:
  `<package> cannot be bundled: <reason>`. By default it says nothing.
- `resolveLocked` follows a lockfile's edges once in each of the ecosystem's environments as
  well, and gives each package `ResolvedPackage.environments`: those whose edges reach it. A
  marker that leaves a package out of an environment then leaves that environment out of the
  files `bundledFiles` keeps. A package no one environment reaches, though each edge to it holds
  in some environment, is no longer bundled. A package that a spec resolved beside the lockfile
  also reaches gains only the environments the spec settles on. An ecosystem with one environment
  for all, as npm has, is unchanged.
