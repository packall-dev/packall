---
"@packall/cli-core": minor
---

`Config.ecosystem` holds the parsed `--ecosystem`. `specArgument(spec)` writes a spec that starts
with `-` as `--spec=<spec>`, as the command a run prints to reproduce itself does.

`resolveOverwrites` takes a `--force-spec` value as naming an output of its own ecosystem only, a
value with no prefix as the default ecosystem's, and reads an exact pin with that ecosystem's
`parseSpec`.
