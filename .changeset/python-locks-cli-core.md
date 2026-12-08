---
"@packall/cli-core": patch
---

A `--file` manifest that names no specs of its own is read only through a lockfile, so it fails
naming the lockfiles looked for when `--lockfile detect` finds none, when the one it finds does not
cover the manifest, and under `--lockfile off`. The refusal of a `--lockfile` path that is not a
lockfile names the default ecosystem's lockfiles rather than npm's. For such a manifest, neither that refusal
nor a lockfile's incomplete-lock error suggests `--lockfile off`.
