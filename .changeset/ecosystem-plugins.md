---
"@packall/host": minor
---

Build a command with `makeBundleCommand` from `@packall/host/cli`. Supply its name,
`toolVersion` and ecosystem plugins. Set `default` to let users choose the ecosystem
for unprefixed specs with `--ecosystem`. Omit it for a fixed single-ecosystem command.

Use `descriptorsFor(input)` for typed form controls and `flagsOf(command)` for the
spellings in help. Plugins own their flags. For example, `--npm:optional` always belongs
to npm and `--optional` is its alias when npm is the default.
