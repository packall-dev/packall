---
"@packall/cli": minor
---

**Breaking for library consumers.** `@packall/cli` exports only `bundleCommand`,
`bundleCommandInput`, `cli`, `descriptors` and `flagDescriptors`. These moved:

- `Tty`, `Config` and the input, prompt, progress and summary helpers: `@packall/host/cli`.
- `Transport`: `@packall/plugin`. A custom transport must also set `readsEveryHeader`.
- `Npmrc` and `LoadedNpmrc`: `@packall/npm`.
- `layerTransport` and `layerTty`: `@packall/host/node`. `layerNpmrc`: `@packall/npm/node`. The
  `@packall/cli/node` entry is gone.

The service keys changed too, so rebuild custom layers against the new imports. `Config` has new
required fields and holds npm's own flags under `ecosystemFlags.npm`. `Config.registry` is a list of
strings instead of an `Option`.

Replace `VERSION` with `bundleCommandInput.toolVersion` and `FlagGroup` with `Setting.Group` from
`@packall/plugin`. In place of `flags` and `specsArgument`, build a command with `makeBundleCommand`
from `@packall/host/cli`. `--prod` is now in the `Selection` group.

`specsWithLockfileError` is gone. Specs can now accompany a lockfile, so drop the check that used it.

Some moved helpers take new arguments:

- `collectInput(config, interactive, ecosystems, help)` also requires the `Path` service.
- `choosePlatforms(resolution, config, current, ecosystems, interactive)` returns a `PlatformChoice`,
  which holds the filter in `platforms`.
- `availablePlatforms` takes the ecosystems last. `parseLockfilePolicy` and `lockfileCandidates` take
  one ecosystem last.

Run a command with `runCommand(bundleCommand, argv)` from `@packall/host/cli`. Effect's
`Command.run` skips the installed command's `--wizard` checks.
