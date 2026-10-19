---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
---

**Breaking for code that builds progress events: a package event carries its ecosystem and the
label the run prints for it.** `PackageResolved`, `DownloadStarted`, `DownloadCompleted` and
`DownloadRetrying` each gain `ecosystem`, the id of the package's ecosystem, and `label`, the
package as `formatPackage` writes it. A package outside the run's default ecosystem has a prefix in
its label, and each ecosystem writes its own name and version. `name` and `version` stay.

In `@packall/cli-core`, `ProgressRenderer` prints `label` on the live line and in a retry, where it
wrote `name@version` itself. A run whose packages all come from npm prints what it printed before.
