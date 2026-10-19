---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/npm": minor
---

**Breaking for library consumers: a command is built from ecosystem plugins, and the flags only
npm reads belong to npm's plugin.** This changes no flag of `packall` or `npmb`, and no bundle
either writes.

In `@packall/cli-core`, `makeBundleCommand({ name, ecosystems, default })` builds a command from
its name and a list of plugins. With one plugin and no `default`, the command is fixed to that
ecosystem and has no `--ecosystem` flag. With `default`, it takes `--ecosystem`,
offers every plugin's id as a choice, and reads a spec with no prefix as the default's. A run
fetches from the registry of the plugin its unprefixed specs belong to. `bundleCommand` in
`@packall/cli` is the `packall` command, built this way, and its `descriptors` and
`flagDescriptors` are the flags of `packall`, in the order `--help` lists them.

An `EcosystemPlugin` is what one ecosystem brings to a command:

- `id`, the `--ecosystem` value and the prefix of a spec.
- `descriptors`, the flags only that ecosystem reads. Each carries `FlagDescriptor.ecosystem`.
- `help`, an `EcosystemHelp`: the ecosystem's name as a sentence uses it, example specs, a
  package's bare name, the file name of the manifest `--file` reads, the `--lockfile` values that
  each ask for one tool's lockfile, and what `--prod` leaves out.
- `ecosystem(run)`, which returns the `Ecosystem` with the options the run's flags give it.
- `backend(run)`, which discovers the ecosystem's configuration and returns its `Registry` layer
  with any warnings. `run` is a `BackendRun`, whose `registries` are the `--registry` values for the
  ecosystem with the prefix removed. `backend` may fail with an `Error`, which the run prints, for a
  value the ecosystem cannot read. The services it needs from the host are the plugin's second type
  parameter. A command requires the services of all its plugins, which `RequirementsOf` names.
- `preflightTimeoutMs(requestTimeoutMs)`.

`definePlugin` builds one, requires `help`, and hands `ecosystem` and `backend` the plugin's own
flags, typed from its descriptors. A plugin's flag cannot share a key or a name with another flag
of the command, and cannot be keyed `specs` or `ecosystem`, which a command reads itself.
`makeBundleCommand` throws on either.

A command takes its description, its positional argument and the example under `--ecosystem`
from the `help` of its plugins. So do the descriptions of `--file`, `--prod` and `--lockfile`. A
command with several plugins names each. The refusal of a `--file` the default ecosystem cannot
read names that ecosystem's manifest. A command built without npm's plugin has no `--npmrc` and no
`--rewrite-tarball-host`, fails on either as on any flag it does not have, and its `--help` names
its own ecosystems, not npm's. `--prod` is a flag every ecosystem reads, and npm reads it as "skip
`devDependencies`".

In `@packall/npm/command`, `npmPlugin` is npm's plugin. It owns `--optional`, `--peer`, `--npmrc`
and `--rewrite-tarball-host`, which `npmDescriptors` holds, and asks the host for `Npmrc` and
`Transport`. `NpmEcosystem.id` is also a static member, so code can name npm without building an
ecosystem.

Flags and input, in `@packall/cli-core`:

- `descriptorsFor(input)` returns the flags of any command, in the order `--help` lists them.
- `sharedDescriptorsFor(help)` returns the flags every ecosystem reads, and
  `sharedFlagsFor(descriptors)` builds their parsers, none of them npm's.
  `help` is a `CommandHelp`: the id and `help` of each plugin, the command's default first.
  `SharedDescriptors` is the type of the result. `flagFor(descriptor)` builds the parser for one
  flag.
- `specsArgumentFor(descriptor)` builds the positional argument. `specsDescriptor` keeps `name` and
  `metavar` and loses `description`, which `specsDescriptorFor(help)` adds.
- A plugin's flag in the registry group is listed before `--timeout`, which is where `--npmrc` and
  `--rewrite-tarball-host` already were.
- `Config.ecosystemFlags` holds the parsed values of the flags the ecosystems own, by key.
  `Config.optional`, `Config.peer`, `Config.npmrc` and `Config.rewriteTarballHost` are gone, so
  read `config.ecosystemFlags.optional`.
- `CommandEcho.ecosystemFlags` takes the arguments `flagArguments(descriptors, values, tty)` writes
  for those flags. Given a `Tty.Service`, `flagArguments` writes the value of a `File`, `FileList`
  or `Directory` flag as `relativeToCwd` renders it. `CommandEcho.optional` and `CommandEcho.peer`
  are gone.
- `CommandEcho.ecosystem` is the `--ecosystem` a run named, when it is not the command's default.
  The command a run prints to reproduce itself then carries the flag.
- `makeBundleCommand` takes an optional `companion`, the name of a second command that reproduces
  any run of this one. It must take `--ecosystem` and have this command's plugins. `npmb` names
  `packall`. A command with no `companion` prints its own alone. `CommandEcho.companion` carries
  the companion's name and the run's ecosystem. Without it, a `CommandEcho` prints one command,
  whatever its `program`.
- `collectInput(config, interactive, ecosystems, help)` takes the run's ecosystems and the
  default ecosystem's `EcosystemHelp`.
- `BundleCommand` takes the services its plugins require as a type parameter.
