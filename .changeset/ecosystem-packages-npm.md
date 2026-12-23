---
"@packall/npm": minor
---

**`@packall/npm` succeeds `@packall/registry-npm`.** Replace the name in imports and in `package.json`.
The main entry and `/node` keep every export.

The package also installs the `npmb` command, and exports npm's plugin for `@packall/host` from
`@packall/npm/plugin` and `@packall/npm/command`.
