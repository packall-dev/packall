---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/npm": minor
---

`npmb` is now its own command, fixed to npm, where it used to be a second name for `packall`. It
has no `--ecosystem` flag, and it accepts `npm:react` as it accepts `react`.

Every command a run prints uses the name that was typed: `--help`, the suggestions in the
"nothing to bundle" error, and the command a run prints to reproduce itself. Under `npmb`, that
command is printed twice, as typed and as the `packall` command it equals: `npmb ms@2.1.3` and
`packall --ecosystem npm ms@2.1.3`. In 0.5.6 it was `packall ms@2.1.3` alone.

**Breaking for scripts that run the built file: each command has its own entry file.** `packall`'s
is published as `@packall/cli/bin/packall`, and `@packall/cli/bin` stays and still runs it. The
built file moves from `dist/bin.js` to `dist/bin/packall.js`.

In `@packall/cli-core`, `Config` and `CommandEcho` each gain an optional `program`, the command a
run was started as. A value without one is a `packall` run, as before. `Program` is the type of
`Config.program`, and `cliConfig` holds the name `packall` and the version.
