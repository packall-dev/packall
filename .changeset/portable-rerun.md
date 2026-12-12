---
"@packall/cli": patch
"@packall/cli-core": patch
"@packall/npm": patch
"@packall/pypi": patch
---

Suggested commands now quote caret ranges so Command Prompt keeps the range and preserve
archive names that start with a dash. When arguments need shell-specific quoting, dry runs
explain how to repeat the command manually.
