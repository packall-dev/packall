---
"@packall/cli": minor
"@packall/npm": minor
"@packall/pypi": minor
---

A `packall`, `npmb` or `pypib` run that writes its bundle prints one line on stdout for each
artifact it created or replaced, in the order the summary lists them, and keeps them under
`--quiet`. A dry run, a kept file and a `--json` run print no path. Earlier releases wrote nothing
to stdout without `--json`, so a script that captures stdout now receives the paths.

A command line that cannot start a run exits `2`: an unknown flag or command, a bad flag value, a
configuration file that cannot be found, read or validated, a spec that does not parse, nothing to
bundle, or a missing or ambiguous lockfile. Earlier releases exited `1` for these. Every other
failure still exits `1`, and a run cancelled at a question exits `130`.

A failed `packall`, `npmb` or `pypib` run under `--json` writes one line of JSON as the last
line of stderr, and still nothing to stdout. The line holds `ok: false`, an `error` with a
stable `code`, its `message` and a `context` of named facts, and the run's `warnings`. A command
line the parser refuses writes the same document in place of the help. Every URL in it loses its
user name, password, query and fragment.

`--json` gains `outcome`, which is `written`, `unchanged` or `planned`, a `status` of `created` or
`replaced` on each artifact, `kept` for the outputs a run left in place at the overwrite prompt,
and `skippedSpecs` for a file's requirements whose condition holds in none of the run's
environments. Its `warnings` now include a `--registry` or `--platform` no package used, what
a registry's configuration warned about, and what an input file or lockfile warned about. Under
`--json`, these no longer reach stderr. The new `experimental` array lists the known features
enabled with `--experimental` in `packall`. Both `npmb` and `pypib` return `experimental: []`.

The text summary marks an artifact that replaced an existing file, lists the files kept at the
overwrite prompt, and says when a run kept every one and wrote nothing.

Under `--layout dir` or `--layout flat`, keeping `bundle-manifest.json` at the overwrite prompt
skips the whole bundle, leaves the output directory unchanged and exits `0`. Keeping only
`IMPORT.md` preserves the guide while the rest of the bundle is written.

A requirements file that includes a URL with `-r` or `-c` fails with a message naming the URL
without its user name, password or query, in place of looking for a file by that name.
A `--json` failure while
writing keeps what resolution warned about, such as a deprecated version. `--json false`, spaced,
turns JSON off for a command line the parser refuses, as `--json=false` does.
