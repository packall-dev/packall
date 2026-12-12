---
"@packall/core": minor
---

**Breaking: `@packall/core` no longer parses npm specs itself.** It exports the abstract class
`Ecosystem<EdgeMetadata, PackageMetadata>`, which each ecosystem extends. Its members are `id`,
`parseSpec`, `formatPackage`, `formatSpec`, `readInputFile` and `lockfiles`, eight methods the walk
calls and five that lay out a bundle. It also exports `makeEcosystems`, which composes ecosystems
into a router, an `Ecosystems`.

`parseSpec` and `parseSpecs` take that router as their second argument, and `parseSpec` returns an
Effect `Result`. An ecosystem's own `parseSpec` takes unprefixed text and returns a `SpecParse`,
either `{ _tag: "Parsed", spec }` or `{ _tag: "Invalid", reason }`. To parse an npm spec directly, call
`new NpmEcosystem().parseSpec(spec)` from `@packall/npm`. A spec's `raw` is now the input exactly
as given. `splitEcosystemPrefix` and `specEcosystem` are exported, and `PackageSpec` gains
`ecosystem`, set only when a spec names an ecosystem other than the run's default.

`formatSpec` takes the router as its second argument and writes a spec in its own ecosystem's
syntax, with the prefix only off the run's default: `react@^19`, `pypi:requests==2.32.3`. The
manifest's `requested` and `roots`, a per-spec archive's `spec` and a root's reason are written
the same way, so an npm spec reads as it did.
