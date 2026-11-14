---
"@packall/cli-core": patch
---

A run's summary says, for each spec its ecosystem left environments out for, which ones and why,
above the warnings and not under `--quiet` or `--json`. `EcosystemHelp.keepEnvironment`
is a plugin's instruction for keeping one, which ends the line, and `TextInput.notes` carries such
lines to `toText`.
