---
"@packall/host": minor
---

**New package: `@packall/host`, which runs packall plugins.** `Host.make` registers plugins, resolves
their configuration and bundles the packages you select, without a terminal.

- `@packall/host/cli` builds and runs commands with `makeBundleCommand` and `runCommand`.
- `@packall/host/node` runs a command in a Node process with `main`, and supplies the terminal and
  network layers.
- `@packall/host/browser` supplies the network layer for a page.

It requires Node `^22.22.2 || ^24.15 || >=26` and `effect@~4.1.2` as a peer. Keep
`@effect/platform-node` at the same version as Effect.
