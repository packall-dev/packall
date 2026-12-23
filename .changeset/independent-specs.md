---
"@packall/cli": minor
"@packall/npm": minor
---

Specs now run beside a `--file` that a lockfile pins, where `packall --file package.json react` used
to fail. The lockfile pins the file's dependencies, and each spec resolves as it would in a run of
its own.
