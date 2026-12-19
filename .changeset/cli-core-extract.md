---
"@packall/cli": minor
---

**Breaking for library consumers.** `@packall/cli` exports `bundleCommandInput`, `bundleCommand`,
`descriptors`, `flagDescriptors` and `cli`. Replace `VERSION` with `bundleCommandInput.toolVersion`.
Run `cli` to read arguments from `Stdio`, or call `runCommand(bundleCommand, argv)` from
`@packall/host/cli` for explicit arguments. Both apply the same wizard checks as the installed
command. Calling Effect's `Command.run` or `Command.runWith` directly bypasses them.

Import the shared helpers, including `Config`, `collectInput`, `announcePlatform`,
`ProgressRenderer`, `toText` and `toJson`, from `@packall/host/cli`.

- To replace `flags` with the full npm parser, call
  `makeBundleCommand({ name, toolVersion, ecosystems: [npmPlugin] })` with `npmPlugin` from
  `@packall/npm/command`. `sharedFlagsFor` omits `--optional`, `--peer`, `--npmrc` and
  `--rewrite-tarball-host`.
- Replace `FlagGroup` with `Setting.Group` from `@packall/plugin`.
- Replace `specsArgument` with `specsArgumentFor(specsDescriptorFor([npmPlugin]))` for npm.
- `collectInput(config, interactive, ecosystems, help)` now needs `Path`, the run's ecosystems
  and their help, default first. Specs can accompany a lockfile, so `specsWithLockfileError` is gone.
- When building `Config` by hand, supply `specFile` (empty list when unused), `ecosystem`,
  `platformThreshold` and `registryFallback`. Replace the optional registry URL with a list
  of strings. Use `all=URL` for the old override across scopes. Move `optional`, `peer`,
  `npmrc` and `rewriteTarballHost` into the resolved settings under `ecosystemFlags.npm`.

`@packall/cli/node` is gone. Import `layerTransport` and `layerTty` from `@packall/host/node`, and
`layerNpmrc` from `@packall/npm/node`.

Rebuild custom layers with the new service keys.

- Import `Tty` from `@packall/host/cli`. Its key changed from `@packall/cli/Tty` to `@packall/host/Tty`.
- Import `Transport` from `@packall/plugin`. Its key changed from `@packall/cli/Transport` to `@packall/plugin/Transport`.
  A custom transport must set `readsEveryHeader` to indicate whether it can read all response headers.
- Import `Npmrc` from `@packall/npm/command`. Its key changed from `@packall/cli/Npmrc` to `@packall/npm/Npmrc`.
  Import the `LoadedNpmrc` type from `@packall/npm` or `@packall/npm/node`.
