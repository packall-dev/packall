---
"@packall/host": minor
---

Build browser-safe Effect commands with `makeBundleCommand` from `@packall/host/cli`.
Map `registrySetting` to a public string list. The command rejects secret, path and
incompatible registry settings before parsing arguments.
Supply the command package’s `toolVersion` for version output and bundle provenance.
For headless bundles, pass your application’s `toolName` and `toolVersion` to `Host.make`.
The name defaults to `packall`.
Run the command with `runCommand` or use `main` from `@packall/host/node` for process signals and streams.
