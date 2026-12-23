---
"@packall/core": minor
---

**Breaking: the engine reads specs through an ecosystem router.** Build one with `makeEcosystems` and
pass it as the second argument of `parseSpec`, `parseSpecs` and `formatSpec`, and as `ecosystems` in
the resolve and bundle options. `parseSpec` returns an Effect `Result`, and a spec's `raw` is the
input as given.

`scope` and `includeDev` are gone from the options, because each ecosystem holds its own dependency
options. Options passed through a variable can still compile with `includeDev: false`, which now has
no effect, so set the ecosystem's own option instead.

Extend the new `Ecosystem` class to support another package registry.
