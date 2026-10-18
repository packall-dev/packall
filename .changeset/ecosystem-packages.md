---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/npm": minor
---

**Breaking for installs and library consumers: `@packall/registry-npm` is now `@packall/npm`, and
it installs `npmb`.** `@packall/cli` installs `packall` alone. The two commands take the same
flags and print the same output as before.

To keep both commands, install both packages:

```bash
npm i -g @packall/cli @packall/npm
```

`npmb`'s entry file is published as `@packall/npm/bin/npmb`.

**`@packall/npm` is `@packall/registry-npm` under a new name.** Replace the name in imports and in
`package.json`. Every export of `@packall/registry-npm` and `@packall/registry-npm/node` keeps its
name. `@packall/npm` declares `engines.node` as `^22.22.2 || ^24.15 || >=26`, the range
`@packall/cli` already declares. It depends on `@packall/cli-core` for `npmb`, so installing it
installs the CLI packages too. Its main entry and `/node` load nothing from `@packall/cli-core`, so
a program that only fetches from a registry does not load the CLI.

**What every command shares is in a new package, `@packall/cli-core`:** the command factory, the
flag descriptors, input, prompts, the progress renderer and the summary. `@packall/cli` exports
`packall`'s own values only: `bundleCommand`, `descriptors`, `flagDescriptors` and `cli`.

`Npmrc`, the service npm's command asks the host for, is in `@packall/npm/command`, and the
`LoadedNpmrc` type it returns is in `@packall/npm/node`. Both were exports of `@packall/cli`.
`@packall/npm/command` also exports npm's plugin, `npmPlugin`, its flags as `npmDescriptors`, and
`npmbCommand`, which a runner that registers `npmb` imports.

Import these from `@packall/cli-core/node`, where they were exports of `@packall/cli/node`:

- `layerTransport` and `layerTty`

`layerNpmrc` is in `@packall/npm/node`. `@packall/cli/node` is gone.

Import every other export of `@packall/cli` from `@packall/cli-core`, under the same name. That
includes `makeBundleCommand`, `definePlugin`, `Tty`, `Transport`, `ProgressRenderer`, `toText`,
`toJson`, `VERSION` and `cliConfig`.

`@packall/cli-core/node` also exports `main`, which runs a command in the current process with
Node's terminal and network layers. Its second argument supplies the services the command's
plugins ask the host for, such as `layerNpmrc`.

The keys of the `Tty`, `Transport` and `Npmrc` services name their new packages:
`@packall/cli-core/Tty`, `@packall/cli-core/Transport` and `@packall/npm/Npmrc`.
