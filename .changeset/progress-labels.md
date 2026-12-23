---
"@packall/core": minor
---

**Breaking for code that builds progress events.** `PackageResolved`, `DownloadStarted`,
`DownloadCompleted` and `DownloadRetrying` gain `ecosystem` and `label`, the package as the run
prints it.
