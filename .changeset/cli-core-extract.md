---
"@packall/cli": minor
---

**Breaking for library consumers.** `@packall/cli` exports only `bundleCommand`,
`bundleCommandInput`, `cli`, `descriptors` and `flagDescriptors`. The rest moved:

- `Tty`, `Config` and the input, prompt, progress and summary helpers: `@packall/host/cli`.
- `Transport`: `@packall/plugin`. A custom transport must also set `readsEveryHeader`.
- `Npmrc` and `LoadedNpmrc`: `@packall/npm`.
- `layerTransport` and `layerTty`: `@packall/host/node`. `layerNpmrc`: `@packall/npm/node`. The
  `@packall/cli/node` entry is gone.

The service keys changed too, so rebuild custom layers against the new imports. `Config` has new
required fields and holds npm's own flags under `ecosystemFlags.npm`.

Replace `VERSION` with `bundleCommandInput.toolVersion` and `FlagGroup` with `Setting.Group` from
`@packall/plugin`. In place of `flags` and `specsArgument`, build a command with `makeBundleCommand`
from `@packall/host/cli`. `--prod` is now in the `Selection` group.

Run a command with `runCommand(bundleCommand, argv)` from `@packall/host/cli`. Effect's
`Command.run` skips the installed command's `--wizard` checks.
