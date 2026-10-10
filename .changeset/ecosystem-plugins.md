---
"@packall/cli": minor
"@packall/registry-npm": minor
---

**Breaking for library consumers: a command is built from ecosystem plugins.** The `packall` and
`npmb` commands take the same flags, print the same `--help` and write the same bundles.

One line of output changes. The `packall` command that `npmb --dry-run` prints beside its own now
names the ecosystem: `packall --ecosystem npm ms@2.1.3`, where it was `packall ms@2.1.3`. The
first line, `npmb ms@2.1.3`, is the same.

`makeBundleCommand({ name, ecosystems, default })` builds a command from its name and a list of
plugins. With one plugin and no `default` the command is fixed to that ecosystem and has no
`--ecosystem` flag, as `npmb` is. With `default` it takes `--ecosystem`, offers every plugin's id
as a choice, and reads a spec with no prefix as the default's. `bundleCommand` is still the
`packall` command, now built this way.

An `EcosystemPlugin` is what one ecosystem brings to a command:

- `id`, the `--ecosystem` value and the prefix of a spec.
- `descriptors`, the flags only that ecosystem reads. Each carries the new
  `FlagDescriptor.ecosystem`.
- `ecosystem(run)`, which returns the `Ecosystem` with the options the run's flags give it.
- `backend(run)`, which discovers the ecosystem's configuration and returns its `Registry` layer
  with any warnings. The services it needs from the host are the plugin's second type parameter.
  A command requires the services of all its plugins, which `RequirementsOf` names.
- `preflightTimeoutMs(requestTimeoutMs)`.

A plugin's flag cannot share a key or a name with another flag of the command, and cannot be
keyed `specs` or `ecosystem`, which a command reads itself. `makeBundleCommand` throws on either.

`definePlugin` builds one and hands `ecosystem` and `backend` the plugin's own flags, typed from
its descriptors. `npmPlugin` is npm's: it owns `--optional` and `--peer`, and asks the host for
`Npmrc` and `Transport` as `bundleCommand` always has. A run fetches from the registry of the
plugin its unprefixed specs belong to.

Flags, in `@packall/cli`:

- `descriptors` and `flagDescriptors` are the flags of `packall`, in the order `--help` lists
  them. `descriptorsFor(input)` returns the same for any command. `sharedDescriptors` holds the
  flags every ecosystem reads, and `npmDescriptors` holds `optional` and `peer`.
- `sharedFlags` replaces `flags`, and has no `optional` or `peer`. `flagFor(descriptor)` builds
  the parser for one flag.
- `Config.ecosystemFlags` holds the parsed values of the flags the ecosystems own, by key.
  `Config.optional` and `Config.peer` are gone, so read `config.ecosystemFlags.optional`.
- `CommandEcho.ecosystemFlags` takes the arguments `flagArguments(descriptors, values)` writes
  for those flags. `CommandEcho.optional` and `CommandEcho.peer` are gone.
- `makeBundleCommand` takes an optional `companion`, the name of a second command that reproduces
  any run of this one. It must take `--ecosystem` and have this command's plugins. `npmb` names
  `packall`, so a `--dry-run` under `npmb` still prints its command under both names. A command
  with no `companion` prints its own alone. `CommandEcho.companion` carries the name and the run's
  ecosystem, and a `CommandEcho` without one prints one command whatever its `program` is.
- `CommandEcho.ecosystem` is the `--ecosystem` a run named, when it is not the command's default.
  The command a `--dry-run` prints to reproduce itself then carries the flag.
- `collectInput(config, interactive, ecosystems)` takes the run's ecosystems as a third argument.
- `BundleCommand` takes the services its plugins require as a type parameter. The commands this
  package ships are `BundleCommand<Npmrc | Transport>`.
- `choosePlatforms` no longer reads `--optional`. It asks when the ecosystems name at least two
  platforms.

In `@packall/registry-npm`, `NpmEcosystem.id` is also a static member, so code can name npm without
building an ecosystem. `NpmEcosystem.platformsOf` returns no platform when the `optional`
option is off. npm narrows by platform along optional edges only, so such a run has none to
choose between. This is what keeps `--interactive --no-optional` from asking.
