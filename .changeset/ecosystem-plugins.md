---
"@packall/host": minor
---

Build a command with `makeBundleCommand` from `@packall/host/cli`. Supply its `name`, its
`toolVersion`, which version output and bundle provenance show, and its ecosystem plugins. Omit
`default` for a command fixed to its one plugin. Set `default` for a mixed command: `--ecosystem`
chooses the ecosystem of unprefixed specs, and the command takes `pack`, `plugin list`,
`plugin show NAME` and `config` subcommands. A bare `<name> [flags] <spec...>` is shorthand for
`pack`, so a package named `pack`, `plugin` or `config` given as the first positional argument
needs `pack` before it or `--spec=`.
`plugin list` and `plugin show` describe each registration's flags and input files, as text or under `--json`.

Plugins own their flags. For example, `--npm:optional` always belongs to npm and `--optional` is
its alias when npm is the default. Each registration also takes `--<id>:file` and
`--<id>:lockfile`, and `--file` and `--lockfile` belong to the default. A plugin's
`registrySetting` names the setting `--registry` fills, which must be a non-secret string list
without path resolution, or building the command throws.

A plugin's flags can use the groups in `Setting.Group` or name their own. Use
`descriptorsFor(input)` for typed form controls and `flagsOf(command)` for the spellings in help.
