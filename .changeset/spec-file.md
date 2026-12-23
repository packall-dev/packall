---
"@packall/cli": minor
"@packall/npm": minor
---

**Breaking: `--file` no longer reads a list of specs.** Change `--file list.txt` to
`--spec-file list.txt`. `--file` reads a `package.json` or a lockfile. `--spec-file` is repeatable and
works beside `--file` and positional specs.
