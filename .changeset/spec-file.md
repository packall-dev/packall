---
"@packall/cli": minor
"@packall/core": minor
---

**Breaking: `--file` no longer reads a list of specs.** `--spec-file` reads it, so
`packall --file list.txt` becomes `packall --spec-file list.txt`. `--file` given such a file fails
with an error that prints that command under the name that was typed.

`--spec-file` takes a text file of any name with one spec per line and `#` and `//` comments, as
`--file` did. Each line is a spec exactly as a positional one is, prefix included. The flag
repeats, it combines with positional specs and with `--file`, and `--specs-file` is a second name
for it. Beside a `--file` that a lockfile pins it is refused, as positional specs are. `--file`
still reads a `package.json` or a lockfile, told apart by content.

The command a run prints to reproduce itself writes each `--spec-file` as its path, and now keeps
the specs that were typed when the run also read `--file`. `CommandEcho` gains `specFiles`, and its
`specs` holds only the typed specs, which `ResolvedInput` carries as `typed`. `Config` gains
`specFile`.

A flag's `alias` can be a word, which is typed with two dashes: `FlagDescriptor.alias` takes either,
and `formatAlias` prints one as it is typed. `FlagType` gains `FileList`, a repeatable file flag.

`@packall/core` exports `readSpecFile` and `parseSpecFile`, which take the ecosystem router and
return the specs. `readInputFile` and `parseInputFile` no longer read a list:
`InputFileOptions.ecosystems` and `InputFileKind.List` are gone, and content that is neither a
`package.json` nor a lockfile fails with the new `UnrecognizedInputFileError`.
