---
"@packall/registry-npm": minor
---

**Deprecated: `@packall/registry-npm` is now `@packall/npm`.** This release re-exports
`@packall/npm` and `@packall/npm/node` at the same version, so code that imports the old name keeps
working while it moves, and gains what `@packall/npm` gains. `@packall/npm`'s changelog lists the
changes and continues this package's history. Replace `@packall/registry-npm` with `@packall/npm` in
imports and in `package.json`. The old name will be deprecated on npm.
