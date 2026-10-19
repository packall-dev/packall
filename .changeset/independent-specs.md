---
"@packall/cli": minor
"@packall/npm": minor
---

Specs now run beside a `--file` whose dependencies a lockfile pins.
`packall --file package.json react` used to stop with "Cannot combine specs with a lockfile". It
now bundles the `react` the lockfile pins and the newest `react`. Specs from `--spec-file` run the
same way.

The lockfile pins the file's dependencies and nothing else. Each spec resolves as it would in a
run of its own, and so do its dependencies. A package both sides reach at one version is
downloaded once. In `per-spec` layout, a spec at exactly a locked root's version shares that
root's archive, which holds what both need. Under the summary's `pinned by` line, the run counts
the specs the lockfile did not pin.

A run with only `--file`, or only specs, bundles and prints what it did before.
