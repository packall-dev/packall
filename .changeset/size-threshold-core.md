---
"@packall/core": minor
---

`plan` and `planLocked` measure platform-specific files against a threshold of 250 MB and report them
in `Resolution.platformFiles`. Set `BundleOptions.platformThreshold` to fail with `PlatformThresholdError`
when the files are known to exceed your own limit, or to `0` to skip the measurement. Sizes known only
as upper bounds never fail a plan, but can still set `platformFiles.exceeded`.

Progress events have a new `Phase.Measure`, so add a case for it where you handle every phase.
