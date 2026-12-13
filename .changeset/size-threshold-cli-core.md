---
"@packall/cli-core": minor
---

`Config` requires `platformThreshold`, which holds `--platform-threshold`, and
`CommandEcho.platformThreshold` echoes it. `Transport.Service`, in `@packall/plugin`, requires `readsEveryHeader`, which
says whether a response's every header can be read, as a page cannot, so a host that builds its own
`Transport` sets it. `choosePlatforms` returns a `PlatformChoice`, the platforms and whether the
size was asked about, and also asks, with each platform's size, when the platform-specific files
exceed the default threshold. A declined question keeps every platform and the warning. `toJson`
takes the run's own warnings as a fourth argument. `EcosystemHelp.narrowEnvironments` names a
plugin's way to narrow a bundle beside `--platform`.
