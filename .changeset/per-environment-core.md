---
"@packall/core": patch
---

An ecosystem can resolve a bundle once for each environment it installs into.
`Ecosystem.environments()` names them, one by default, and the walk selects a root's versions and
walks its closure in each, handing the environment to `selectVersions` as
`VersionSelection.environment` and to `followsEdge` and `requiresEdge` as their third argument. The
bundle holds the union, and a root's versions are listed best first across them. Where an
ecosystem has several, one no version of the root installs in is skipped, and one the root's walk
cannot be completed in is left out for that root with a warning. The root fails only when it is
resolved in none of them. A walk that fails records none of the packages it found, and
`ResolveOptions.maxVersions` applies in each environment. `NoMatchingVersionsError.environment` names the
environment no version installs in.

`Ecosystem.installsOneVersion` says whether an installation holds one version of each package. When
it does, a package several dependencies reach in one walk also gets the best version that
satisfies all of them, and a dependency of a version that lost to such a version no longer counts.
The walk fails with `VersionConflictError`, naming each required dependency and its best match,
when no version satisfies the required ones. By default it does not, so npm resolves as before.

`PackageSpec.condition` holds what decides which environments a spec applies in, such as a Python
requirement's environment marker, which `Ecosystem.conditionHolds` reads. A spec whose condition
holds in none of them fails with `InvalidSpecError`. `Ecosystem.formatSpec` takes it as its fourth
argument, and `dedupeSpecs` keeps specs with other conditions apart.
