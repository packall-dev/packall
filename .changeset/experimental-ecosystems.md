---
"@packall/cli": minor
---

**PyPI is experimental in `packall`.** A run that bundles from PyPI, through a `pypi:` prefix,
`--ecosystem pypi`, or a requirements or `pylock.toml` file, needs `--experimental pypi`, and
without it fails before any registry work, says to pass `--experimental pypi`, and exits 2 with
the code `experimental_not_enabled`. With it, the run prints one notice on stderr, or adds it to `warnings` under `--json`. A run that
bundles from npm alone needs no flag and prints what it did. `--experimental` takes any name, is
repeatable, and warns about a name that is not experimental in this version, so a script keeps
working after a feature graduates. `--experimental-strict` makes that warning an error,
`invalid_value`. The `--json` document lists the features the run enabled in `experimental`, and
the command a run prints to reproduce itself carries the `--experimental` names it needed.
