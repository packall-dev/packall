---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
---

**Breaking: a bare `--registry <url>` no longer overrides the `@scope:registry` lines in your
`.npmrc`.** It replaces the default registry and nothing else. To send every package to one
registry, as `--registry <url>` did, write `--registry 'npm:*=<url>'`, or `--registry all=<url>`,
which needs no quotes.

`--registry` is repeatable, and an entry says which packages it is for:

| Entry                    | Asked for                                                                       |
| ------------------------ | ------------------------------------------------------------------------------- |
| `<url>`                  | every package whose scope has no registry of its own                            |
| `@scope=<url>`           | that scope's packages, ahead of every other registry                            |
| `*=<url>` or `all=<url>` | every package no `@scope=` entry claims, in place of the registries in `.npmrc` |

An entry may start with an ecosystem prefix, as a spec may: `npm:@acme=https://npm.acme.example`.
A value that is none of these fails the run before any request is made.

Each package gets an ordered list of registries. The `@scope=` entries for its scope come first.
The `*=` entries follow, or without any, `.npmrc`'s line for the scope and then the default
registry. Only the first registry on the list is asked.

The new `--registry-fallback` asks the next registry when one answers that it does not know the
package. A registry that rejects the request or cannot be reached still stops the run. The flag is
off by default because a private name missing from its registry would be asked of the next one,
which may be public.

A lockfile and the specs beside it share one answer for each package, so a package both name
comes from one registry.

Versions are never merged across registries. The first registry that knows a name serves every
version of it. When it holds no version the range accepts and the package had another registry to
ask, the error names the registry that answered.

Without `--registry-fallback`, the run warns about an entry that sits behind another for the same
packages, because it can never be asked. It warns about a bare entry beside a `*=` entry either
way.

`--rewrite-tarball-host` fetches a tarball from the registry that answered for its package. A
`--dry-run` echoes every `--registry` as it was typed, and `--registry-fallback`. Bundles and their
manifests are unchanged.

In `@packall/core`:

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

In `@packall/npm`:

- `NpmRegistryOptions.registries`, a list of `RegistryEntry`, replaces `registry`. For what
  `{ registry: url }` did, pass `{ registries: [{ _tag: "CatchAll", url }] }`. `_tag: "Default"`
  leaves `.npmrc`'s scopes in force.
- `parseRegistryEntry` reads an entry from text and `formatRegistryEntry` writes one back.
  `registryCandidates` returns a package's registries in order. `unaskedEntries` finds the entries
  that can never be asked.
- An HTTP 405 for a package is a `RegistryResponseError` with `status: 405`. It was a
  `PackageNotFoundError`, which a fallback would have taken as leave to ask the next registry.
- `NpmRegistryService.packument` takes the registry as its second argument, and the backend caches
  packuments by registry and name.

In `@packall/cli-core`:

- `--registry` is a repeatable flag, so `Config.registry` is the list of values as typed.
  `Config.registryFallback` is new, and so is `registryFallback` in the `descriptors` of
  `@packall/cli`.
- `CommandEcho.registries` replaces `registry`, and `CommandEcho.registryFallback` is new.
- A plugin's `backend(run)` receives `run.registries`: the `--registry` values for its ecosystem,
  with the prefix removed. `BackendRun` is its type. `backend` may fail with an `Error`, which the
  run prints, for a value the ecosystem cannot read.
- A run fetches from one plugin's registry. A `--registry` value whose prefix names another
  plugin of the command is not used, and the run warns about it.
