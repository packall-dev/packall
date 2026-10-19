---
"@packall/npm": minor
---

**Breaking: the backend takes a list of registry entries.**

- `NpmRegistryOptions.registries`, a list of `RegistryEntry`, replaces `registry`. For what
  `{ registry: url }` did, pass `{ registries: [{ _tag: "CatchAll", url }] }`. `_tag: "Default"`
  leaves `.npmrc`'s scopes in force.
- `parseRegistryEntry` reads an entry from text and `formatRegistryEntry` writes one back.
  `registryCandidates` returns a package's registries in order. `unaskedEntries` finds the entries
  that can never be asked.
- An HTTP 405 for a package is a `RegistryResponseError` with `status: 405`. It was a
  `PackageNotFoundError`, which a fallback would have taken as leave to ask the next registry.
- The backend caches packuments by registry and name.
