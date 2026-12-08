---
"@packall/cli-core": patch
---

A `--file` manifest that names no specs of its own is read only through a lockfile, so it fails
naming the lockfiles looked for when `--lockfile detect` finds none, when the one it finds does not
cover the manifest, and under `--lockfile off`. A lockfile above it that cannot be read fails with
its own error. The refusal of a `--lockfile` path that is not a lockfile names the default
ecosystem's lockfiles rather than npm's.

`--lockfile off` is suggested only where it would resolve version ranges: not for such a manifest,
and not for a lockfile passed with `--file`, whether the lockfile is incomplete, pins versions the
registry does not serve, or is not a lockfile at all.
