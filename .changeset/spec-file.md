---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
---

**Breaking: `--file` no longer reads a list of specs.** `--spec-file` reads it. Change
`packall --file list.txt` to `packall --spec-file list.txt`. A list given to `--file` now fails,
and the error prints that command under the name you typed.

`--spec-file` takes a text file of any name, with one spec per line and `#` and `//` comments. It
reads a line exactly as a positional spec, prefix included. You can repeat the flag, and add
positional specs and `--file`. `--specs-file` is the same flag under a second name.

`--file` reads a `package.json` or a lockfile, and tells them apart by content.

The command a run prints to reproduce itself writes each `--spec-file` as its path. It also keeps
the specs you typed when the run read `--file`. It used to drop them.

In `@packall/cli-core`, `Config` gains `specFile` and `CommandEcho` gains `specFiles`.
`CommandEcho.specs` holds only the specs given as arguments, and `ResolvedInput.typed` carries
them. `FlagDescriptor.alias` can be a word, which is typed with two dashes, and `formatAlias`
prints an alias as it is typed. `FlagType` gains `FileList`, a file flag that repeats.

In `@packall/core`, `readSpecFile` and `parseSpecFile` read a spec list, and both take the
ecosystem router. `readInputFile` no longer reads one, and neither does `parseInputFile`, now in
`@packall/npm`, so `InputFileKind.List` is gone. A spec list, or any other non-empty text that
does not start with `{` and is not a lockfile npm recognises, fails with the new
`UnrecognizedInputFileError`. An empty file fails with `InvalidInputFileError`, as before.
