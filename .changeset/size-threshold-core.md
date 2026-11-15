---
"@packall/core": minor
---

`plan` and `planLocked` measure a resolution's platform-specific files against a size threshold
and set `Resolution.platformFiles`, a `PlatformFiles`. `BundleOptions.platformThreshold` gives the
threshold in megabytes. Absent, it is `DEFAULT_PLATFORM_THRESHOLD`, 250, and nothing fails. Given,
it is a limit, and `plan` fails with `PlatformThresholdError`, now in `BundlerError`, when the files
exceed it even at the least they can be. `0` measures nothing.

`Ecosystem.filePlatforms(manifest, dist)` names the platforms one file is built for, by default the
version's `platformsOf`, and `Ecosystem.sizeBound(dist)` gives the most bytes a file can be, by
default none. `Ecosystem.staysOffPlatform(manifest, dist, required)` says whether a file stays in a
bundle narrowed to other platforms, by default never, and such a file counts under every platform.
`PackageDist.size` is a file's length where the registry gives it, and the optional
`Registry.Service.size` asks it for one it does not give. `formatBytes` renders a byte count, `formatSize` a size that may be an upper
bound or short of files with no size, and `Phase.Measure` is the phase in which the registries are asked.
