---
"@packall/cli": patch
"@packall/npm": patch
---

A command line the parser refuses now prints the help and the error on stderr, and nothing on
stdout. A requested `--help` or `--version` still prints on stdout.
