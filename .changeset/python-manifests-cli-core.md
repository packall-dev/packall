---
"@packall/cli-core": minor
---

`PluginRun.fileSettings` hands a plugin the `settings` its ecosystem read from `--file`, and then
from the lockfile that pins it, when the run builds that ecosystem and its backend. `collectInput`
returns them as `ResolvedInput.fileSettings`, with the specs the file supplied as
`ResolvedInput.fromFile`, and `pinFromLockfile` the lockfile's as `PinnedLockfile.settings`. A
spec a file supplies whose condition holds in none of the run's environments is skipped with a
note, including one the platforms chosen at the prompt leave out, and two specs that differ only in their condition are both kept.

A `--file` the default ecosystem does not read is refused as before, and the refusal also names
each other ecosystem of the command that reads it, with `-e <id>` and the command
`EcosystemHelp.command` names. `EcosystemHelp.textFormat` names an ecosystem's text format, which
`--file`'s help and that refusal list. A file no lockfile pins, a manifest or a lockfile, skips
lockfile detection, and `--lockfile` with a manager or a path is refused for it. `collectInput` takes the command's
ecosystems' help, the default's first.
