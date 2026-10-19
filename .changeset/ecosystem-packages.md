---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/npm": minor
---

**Breaking for installs and library consumers: `@packall/registry-npm` is now `@packall/npm`, and
it installs `npmb`.** `@packall/cli` installs `packall` alone. To keep both commands, install both
packages:

```bash
npm i -g @packall/cli @packall/npm
```

`npmb`'s entry file is published as `@packall/npm/bin/npmb`.

**`@packall/npm` is `@packall/registry-npm` under a new name.** Replace the name in imports and in
`package.json`. Every export of `@packall/registry-npm` and `@packall/registry-npm/node` keeps its
name. `@packall/npm` depends on `@packall/cli-core` for `npmb`, so installing it installs
`@packall/cli-core` too. Its main entry and `/node` load nothing from `@packall/cli-core`, so a
program that only fetches from a registry does not load the CLI.

**The library half of `@packall/cli` is a new package, `@packall/cli-core`.** It holds what every
command shares: the command factory, the flag descriptors, input, prompts, the progress renderer
and the summary. `@packall/cli` keeps `packall`'s own values: `bundleCommand`, `descriptors`,
`flagDescriptors` and `cli`. It depends on `@packall/cli-core` and `@packall/npm`, in place of
`@packall/core`, `@packall/registry-npm` and the `@effect/platform-node` packages.

Import every other export of `@packall/cli` from `@packall/cli-core`, under the same name: `Config`,
`Tty`, `Transport`, `collectInput`, `ProgressRenderer`, `toText`, `toJson`, `VERSION` and the rest.
Five are exceptions:

- `Npmrc`, the service npm's command asks the host for, is in `@packall/npm/command`.
- `LoadedNpmrc`, the type it returns, is in `@packall/npm/node`, which already exported it.
- `sharedFlagsFor` replaces `flags`, and `specsArgumentFor` replaces `specsArgument`.
- `specsWithLockfileError` is gone.

`@packall/cli/node` is gone. Import `layerTransport` and `layerTty` from `@packall/cli-core/node`,
and `layerNpmrc` from `@packall/npm/node`.

`@packall/cli-core/node` also exports `main`, which runs a command in the current process with
Node's terminal and network layers. Its second argument supplies the services the command's
plugins ask the host for, such as `layerNpmrc`. `@packall/npm/command` exports `npmbCommand`, the
`npmb` command, for a runner that registers it.

The keys of the `Tty`, `Transport` and `Npmrc` services name their new packages:
`@packall/cli-core/Tty`, `@packall/cli-core/Transport` and `@packall/npm/Npmrc`.
