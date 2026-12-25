---
"@packall/npm": patch
"@packall/cli": patch
---

A `package.json` that gives one name in `devDependencies` and another block now bundles with its
`pnpm-lock.yaml` when the two entries are aliases of different packages. The run used to report the dev
package as missing, though pnpm does not install it.
