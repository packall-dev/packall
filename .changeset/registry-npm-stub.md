---
"@packall/registry-npm": minor
---

**Deprecated: `@packall/registry-npm` is now `@packall/npm`.** This release re-exports
`@packall/npm` and `@packall/npm/node` from the exact dependency version it installs.
The two packages can have different versions. This changelog tracks the shim. See the
[`@packall/npm` changelog](https://packall.vercel.app/docs/npm/changelog) for backend changes.
Replace `@packall/registry-npm` with `@packall/npm` in imports and in `package.json`.
The old name will be deprecated on npm.
