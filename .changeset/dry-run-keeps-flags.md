---
"@packall/cli": patch
"@packall/host": patch
"@packall/npm": patch
"@packall/pypi": patch
---

The command a dry run prints now repeats `--timeout`, `--retries`, `--concurrency`,
`--layout-threshold`, `--save-config`, `--print-absolute-path`, `--quiet`, `--interactive`,
`--non-interactive`, `--accessible`, `--no-color` and `--yes` when you pass them.
