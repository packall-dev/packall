---
"@packall/cli-core": patch
"@packall/cli": patch
"@packall/npm": patch
"@packall/pypi": patch
---

A command line the parser refuses now prints the help and then the error on stderr, and
nothing on stdout, so `packall --nonsense > out.txt` leaves the file empty. The help is styled
only when stderr is a terminal. A requested `--help` or `--version` still prints on stdout,
and `--json` still writes one failure document to stderr.
