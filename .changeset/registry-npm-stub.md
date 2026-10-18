---
"@packall/registry-npm": minor
---

**Deprecated: `@packall/registry-npm` is now `@packall/npm`.** This release re-exports
`@packall/npm` and `@packall/npm/node`, so code that imports the old name keeps working while it
moves. Replace `@packall/registry-npm` with `@packall/npm` in imports and in `package.json`. The
old name gets no new features and will be deprecated on npm.
