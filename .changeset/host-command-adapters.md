---
"@packall/host": minor
---

Build browser-safe Effect commands with `makeBundleCommand` from `@packall/host/cli`.
Map `registrySetting` to a public string list. The command rejects secret, path and
incompatible registry settings before parsing arguments.
Supply the application’s `toolVersion` for version output and bundle provenance.
Run the command with `runCommand` or use `main` from `@packall/host/node` for process signals and streams.
