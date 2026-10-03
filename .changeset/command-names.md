---
"@packall/cli": minor
---

`npmb` is now its own command, fixed to npm, where it used to be a second name for `packall`. It
has no `--ecosystem` flag, it accepts `npm:react` as it accepts `react`, and a spec whose prefix
names another ecosystem fails the run with a message that points at `packall`.

Every command a run prints uses the name that was typed: `--help`, the suggestions in the
"nothing to bundle" and lockfile-conflict errors, and the command a `--dry-run` prints to
reproduce itself. Under `npmb`, `--dry-run` prints that command twice, as typed and as the
`packall` command it equals.

Each command has its own entry file, published as `@packall/cli/bin/packall` and
`@packall/cli/bin/npmb`. `@packall/cli/bin` stays, and still runs `packall`. The built files move
from `dist/bin.js` to `dist/bin/packall.js` and `dist/bin/npmb.js`.

New exports: `makeBundleCommand`, which builds a command from a name and, for a fixed command, its
ecosystem; `npmbCommand` and `bundleCommands`, beside `bundleCommand`; the `BundleCommand` and
`Program` types; the `Ecosystem` enum; and `cliConfig`, which holds the name `packall` and the
version. `Config` and `CommandEcho` each gain an optional `program`, and a value without one is a
`packall` run, as before.
