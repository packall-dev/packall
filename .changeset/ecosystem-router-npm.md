---
"@packall/npm": minor
---

`NpmEcosystem` is npm's implementation of `@packall/core`'s `Ecosystem`.
`new NpmEcosystem().parseSpec("react@18.2.0")` parses an npm spec and returns a `SpecParse`,
either `{ _tag: "Parsed", spec }` or `{ _tag: "Invalid", reason }`.
`validatePackageName` is exported.
