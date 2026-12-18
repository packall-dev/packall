---
"@packall/host": minor
---

**New package: `@packall/host`, which runs packall plugins.** `Host.make` registers plugins under
names and aliases, chooses the default, and can replace a registration's implementation. Pass
your application's `toolName` and `toolVersion` for bundle provenance; the name defaults to
`packall`. `resolveConfig` validates configuration from every source, `inspect` previews routing
and experimental approvals without running a plugin, and `bundle` resolves and writes the
selected packages. `projectRunInputs` builds the inputs one registration's plugin receives.

`@packall/host/cli` holds the browser-safe command factory, `makeBundleCommand`, with flag
descriptors, input readers, prompts, the progress renderer and summary formatters. `runCommand`
runs a command with explicit arguments, installs `layerPresenter` and sends wizard questions and
messages to stderr. `formatError` preserves the backend's advice when it labels a failure.

`@packall/host/node` exports `main`, which runs a command in the current process with Node's
terminal, network and signal handling. Its second argument supplies the services the command's
plugins ask the host for beyond `Transport`, such as npm's `Npmrc`. It also exports `layerTty`,
`layerTransport`, `userConfigDir` and `userConfigLocations`. `@packall/host/browser` exports the
browser's `layerTransport`.
