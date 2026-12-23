---
"@packall/core": minor
---

`plan` and `planLocked` measure platform-specific files against a threshold of 250 MB and report them
in `Resolution.platformFiles`. Set `BundleOptions.platformThreshold` to fail with `PlatformThresholdError`
over your own limit, or to `0` to skip the measurement.
