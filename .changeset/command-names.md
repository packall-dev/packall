---
"@packall/npm": minor
---

`npmb` is now its own command, fixed to npm, where it used to be a second name for `packall`. It
has no `--ecosystem` flag, and it accepts `npm:react` as it accepts `react`.
`npmb --version`, the bundle manifest and a newly written `IMPORT.md` identify `npmb` and the
version of `@packall/npm`.

Everything `npmb` prints names `npmb`: `--help`, the suggestions in the "nothing to bundle" error,
and the command a run prints to reproduce itself. That command is now printed twice, as typed and as
the `packall` command it equals: `npmb ms@2.1.3` and `packall --ecosystem npm ms@2.1.3`.
