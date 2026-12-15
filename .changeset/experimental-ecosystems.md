---
"@packall/cli": minor
---

**PyPI is experimental in `packall`.** A run that bundles from PyPI warns once by default.
Pass `--experimental pypi` to approve it. Under `--experimental-policy deny`, unapproved
use fails before registry work with exit code 2 and `experimental_not_enabled`.
`--experimental` takes any name, is
repeatable, and warns about a name that is not experimental in this version, so a script keeps
working after a feature graduates. `--experimental-strict` makes that warning an error,
`invalid_value`. The `--json` document lists the features the run enabled in `experimental`, and
the command a run prints to reproduce itself carries the `--experimental` names it needed.
