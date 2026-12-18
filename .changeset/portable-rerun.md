---
"@packall/cli": patch
"@packall/host": patch
"@packall/npm": patch
"@packall/pypi": patch
---

Suggested commands now quote caret ranges so Command Prompt keeps the range, and quote an
argument holding `<`, `>` or `*`, which a shell reads as a redirect or a glob: `npmb react@>=18`
pasted unquoted writes a file named `=18`. They also preserve archive names that start with a
dash. When arguments need shell-specific quoting, dry runs explain how to repeat the command
manually.
