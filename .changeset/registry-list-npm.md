---
"@packall/npm": minor
---

**Breaking: `NpmRegistryOptions.registries` replaces `registry`.** For what `{ registry: url }` did,
pass `{ registries: [{ _tag: "CatchAll", url }] }`. `_tag: "Default"` leaves `.npmrc`'s scopes in
force.

An HTTP 405 for a package is now a `RegistryResponseError` rather than a `PackageNotFoundError`.
