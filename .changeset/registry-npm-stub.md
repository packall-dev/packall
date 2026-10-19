---
"@packall/registry-npm": minor
---

**Deprecated: `@packall/registry-npm` is now `@packall/npm`.** This release re-exports
`@packall/npm` and `@packall/npm/node` at the same version, so code that imports the old name keeps
working while it moves, and gains what `@packall/npm` gains. The changes since 0.5.6 are listed in
`@packall/npm`'s changelog, which continues this package's history. Replace
`@packall/registry-npm` with `@packall/npm` in imports and in `package.json`. The old name will be
deprecated on npm.
