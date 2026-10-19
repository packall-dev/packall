---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/npm": minor
---

`npmb` is now its own command, fixed to npm, where it used to be a second name for `packall`. It
has no `--ecosystem` flag, it accepts `npm:react` as it accepts `react`, and a spec whose prefix
names another ecosystem fails the run with a message that points at `packall`.

Every command a run prints uses the name that was typed: `--help`, the suggestions in the
"nothing to bundle" error, and the command a `--dry-run` prints to reproduce itself. Under `npmb`,
`--dry-run` prints that command twice, as typed and as the `packall` command it equals:
`npmb ms@2.1.3` and `packall --ecosystem npm ms@2.1.3`. It printed `packall ms@2.1.3` alone.

Each command has its own entry file. `packall`'s is published as `@packall/cli/bin/packall`, and
`@packall/cli/bin` stays and still runs it. The built file moves from `dist/bin.js` to
`dist/bin/packall.js`.

In `@packall/cli-core`, `Config` and `CommandEcho` each gain an optional `program`, the command a
run was started as. A value without one is a `packall` run, as before. `Program` is the type of
`Config.program`, and `cliConfig` holds the name `packall` and the version.
