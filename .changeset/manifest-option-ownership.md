---
"@packall/core": patch
"@packall/host": patch
---

Keep `layout`, `platformThreshold`, `allVersions`, `includePrerelease` and `integrityVerified`
out of `Ecosystem.manifestOptions`. Bundling stops before writing any output if an adapter
supplies a reserved key or two registrations give the same manifest option different JSON
values. Registrations can share keys such as `platforms` when the values agree.
