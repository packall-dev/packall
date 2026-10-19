---
"@packall/cli-core": minor
---

`Config` gains `specFile`, every `--spec-file` in the order given, and `CommandEcho` gains
`specFiles`. `CommandEcho.specs` holds only the specs given as arguments, and
`ResolvedInput.typed` carries them. `FlagDescriptor.alias` can be a word, which is typed with two
dashes, and `formatAlias` prints an alias as it is typed. `FlagType` gains `FileList`, a file flag
that repeats.
