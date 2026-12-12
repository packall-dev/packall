---
"@packall/core": patch
---

`BundleResult.unverified` now lists a package once if any downloaded file has only unsupported
checksums or none at all. `unverifiedFiles` counts those files per package even when
`verifyIntegrity` is off.
