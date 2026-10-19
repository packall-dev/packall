---
"@packall/core": minor
---

**Breaking: a package can have more than one registry to ask.**

- `Registry.Service.candidates(name)` replaces `registryFor(name)`. It returns the registries to
  ask for a package, in order, and never an empty list. `packument` and `download` each take the
  registry to ask as a new last argument. A backend with one registry returns it alone from
  `candidates` and can ignore the argument.
- `ResolvedPackage.registry` is the registry the package's manifest came from. The engine passes
  it to `download`.
- `ResolveOptions.registryFallback` turns the fallback on. `defaultResolveOptions` and
  `defaultBundleOptions` set it to `false`.
- `LockfileOutOfDateError` names the registry that answered for a pin it does not serve. Each
  entry of `missing` carries a `registry`, and a line of the message names its own when that is
  not the one in the headline.
- `PackageNotFoundError.asked` lists every registry that was asked, and its constructor takes the
  ones after the first as a third argument. `VersionNotFoundError.registry` and
  `NoMatchingVersionsError.registry` name the registry that answered when the package had more
  than one, and each constructor takes it as a fourth argument.
