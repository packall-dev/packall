---
"@packall/cli": minor
"@packall/core": minor
---

**Breaking for library consumers: the flags and help text only npm reads come from npm's plugin.**
The `packall` and `npmb` commands take the same flags, print the same `--help` in the same order
and write the same bundles. The command a run prints to reproduce itself now carries `--npmrc`
and `--rewrite-tarball-host` when they were given, with the `.npmrc` path written relative to the
working directory. Without them, the printed command could reach other registries than the run did.

A command built without `npmPlugin` has no `--npmrc` and no `--rewrite-tarball-host`, and fails on
either as on any flag it does not have. Its `--help` names its own ecosystems where it used to say
"npm packages", `package.json` and `lodash`.

In `@packall/cli`:

- `EcosystemPlugin.help` is an `EcosystemHelp`, and `definePlugin` requires it. It holds the
  ecosystem's name as a sentence uses it, example specs, a package's bare name, the file name of
  the manifest `--file` reads, the `--lockfile` values that each ask for one tool's lockfile, and
  what `--prod` leaves out.
- A command writes its description, its positional argument, the example under `--ecosystem` and
  the descriptions of `--file`, `--prod` and `--lockfile` from the `help` of its plugins. A command
  with several plugins names each. The refusal of a `--file` the default ecosystem cannot read
  names that ecosystem's manifest.
- `npmDescriptors` holds `npmrc` and `rewriteTarballHost` beside `optional` and `peer`.
  `Config.npmrc` and `Config.rewriteTarballHost` are gone, so read `config.ecosystemFlags.npmrc`.
  `--prod` is still a flag every ecosystem reads, and npm still reads it as "skip
  `devDependencies`".
- `sharedDescriptorsFor(help)` and `sharedFlagsFor(descriptors)` are functions, because three of
  the descriptions depend on the command's ecosystems. `help` is a `CommandHelp`: the id and
  `help` of each plugin, the command's default first. `SharedDescriptors` is the type of the
  result.
- `specsArgumentFor(descriptor)` replaces `specsArgument`. `specsDescriptor` keeps `name` and
  `metavar` and loses `description`, which `specsDescriptorFor(help)` adds.
- `collectInput` takes the default ecosystem's `EcosystemHelp` as a fourth argument.
- `flagArguments` takes an optional `Tty.Service` as a third argument. Given one, it writes the
  value of a `File`, `FileList` or `Directory` flag as `relativeToCwd` renders it.
- A plugin's flag in the registry group is listed before `--timeout`, which is where `--npmrc` and
  `--rewrite-tarball-host` already were.
- `Transport.Options.tls` and `Transport.Service.failureVisibility` are typed from `@packall/core`.

In `@packall/core`, new exports: the `TlsSettings` type, `strictTls`, `TransportFailureVisibility`,
`connectTimeoutFor` and `DEFAULT_PREFLIGHT_TIMEOUT`. They were defined in `@packall/registry-npm`,
which still exports all five, so a backend for another ecosystem can use them without depending on
npm's.
