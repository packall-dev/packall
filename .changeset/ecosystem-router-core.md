---
"@packall/core": minor
---

**Breaking: the engine reads specs through an ecosystem router.** Build one with `makeEcosystems` and
pass it as the second argument of `parseSpec`, `parseSpecs` and `formatSpec`, and as `ecosystems` in
the resolve and bundle options. `parseSpec` returns an Effect `Result`, and a spec's `raw` is the
input as given.

`scope` is gone from the options, because each ecosystem holds its own dependency options. Extend
the new `Ecosystem` class to support another package registry.
