---
"@packall/cli": minor
"@packall/npm": minor
---

**A size threshold for platform-specific files.** Once a run resolves, it adds up the files built
for a platform.
Over 250 MB, a terminal that can ask offers each platform with the size the bundle would be with
it alone, and narrows to the ones kept. Where nothing can be asked, under `--yes`, `--json` or a
pipe, the run keeps every platform and warns. Once `--platform` names the platforms, nothing is
asked and the default threshold does not warn.

`--platform-threshold MB` makes the number a limit: over it, the run exits 1 before assembling the bundle,
naming the platforms that fit alone, and `--yes` does not lift it. `--platform-threshold 0`
removes the limit and the warning, and a negative value is refused. A limit you give is echoed in the command printed to run again.
`--json` reports `platformFiles` once the threshold is exceeded, with the threshold as
`{ mb, source }`, where `source` is `explicit` for a `--platform-threshold` you passed and
`default` otherwise.

An npm packument gives a tarball's unpacked size, not its own, so the run asks the registry for
the size, with a one-byte ranged request, when the upper bounds cross the threshold or a tarball
has no bound. When only upper bounds cross a limit, the run warns.
