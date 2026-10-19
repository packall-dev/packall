---
"@packall/cli-core": minor
---

`availablePlatforms(resolution, ecosystems)` and
`choosePlatforms(resolution, config, current, ecosystems, interactive)` take the run's ecosystems,
which name the platforms each package is published for. `choosePlatforms` no longer reads
`--optional`. It asks when the ecosystems name at least two platforms, so with npm,
`--interactive --no-optional` still does not ask.
