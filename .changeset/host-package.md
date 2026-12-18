---
"@packall/host": minor
---

**New package: `@packall/host`, which runs packall plugins.** `Host.make` registers plugins under
names and aliases, chooses the default, and can replace a registration's implementation.
`resolveConfig` validates configuration from every source, `inspect` previews routing and
experimental approvals without running a plugin, and `bundle` resolves and writes the selected
packages. `projectRunInputs` builds the inputs one registration's plugin receives.
`@packall/host/browser` and `@packall/host/node` supply the platform layers, and
`@packall/host/node` also exports `userConfigDir` and `userConfigLocations`.
