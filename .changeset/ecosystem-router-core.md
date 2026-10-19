---
"@packall/core": minor
---

**Breaking: `@packall/core` no longer parses npm specs itself.** It exports the abstract class
`Ecosystem<EdgeMetadata, PackageMetadata>`, which each ecosystem extends. Its members are `id`,
`parseSpec`, `formatPackage`, `readInputFile` and `lockfiles`, seven methods the walk calls and
five that lay out a bundle. It also exports `makeEcosystems`, which composes ecosystems into a
router, an `Ecosystems`.

`parseSpec` and `parseSpecs` take that router as their second argument, and `parseSpec` returns an
Effect `Result` rather than throwing. To parse an npm spec as `parseSpec(spec)` did, call
`new NpmEcosystem().parseSpec(spec)` from `@packall/npm`. A spec's `raw` is now the input exactly
as given. `splitEcosystemPrefix` is exported, and `PackageSpec` gains `ecosystem`, set only when a
spec names an ecosystem other than the run's default.
