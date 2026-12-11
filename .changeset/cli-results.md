---
"@packall/cli": minor
"@packall/npm": minor
"@packall/pypi": minor
---

A failed `packall`, `npmb` or `pypib` run under `--json` writes one line of JSON as the last
line of stderr, and still nothing to stdout. The line holds `ok: false`, an `error` with a
stable `code`, its `message` and a `context` of named facts, and the run's `warnings`. A command
line the parser refuses writes the same document in place of the help. Every URL in it loses its
user name, password, query and fragment.

`--json` gains `outcome`, which is `written`, `unchanged` or `planned`, a `status` of `created` or
`replaced` on each artifact, `kept` for the outputs a run left in place at the overwrite prompt,
and `skippedSpecs` for a file's requirements whose condition holds in none of the run's
environments. Its `warnings` now include a `--registry` or `--platform` no package used and what
a registry's configuration warned about. Under `--json`, these no longer reach stderr. Every
other field is unchanged.

The text summary marks an artifact that replaced an existing file, lists the files kept at the
overwrite prompt, and says when a run kept every one and wrote nothing.
