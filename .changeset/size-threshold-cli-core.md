---
"@packall/cli-core": minor
---

`Config.platformThreshold` holds `--platform-threshold`, and `CommandEcho.platformThreshold` echoes
it. `choosePlatforms` returns a `PlatformChoice`, the platforms and whether the size was asked about,
and also asks, with each platform's size, when the platform-specific files exceed the default
threshold. `platformWarning` builds the warning for a bundle over it, `toJson` takes the run's own
warnings as a fourth argument, and `sized` renders a size that may be an upper bound.
`EcosystemHelp.narrowEnvironments` names a plugin's way to narrow a bundle beside `--platform`.
`Transport.Service.readsEveryHeader` says whether a response's every header can be read, which a
page cannot.
