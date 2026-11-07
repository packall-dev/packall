---
"@packall/web": patch
---

The API reference shows `digestOf`, `hexDigestOf`, `verifyIntegrity`, `bundle`, `bundleLocked` and
`bundleResolved` requiring Effect's `Digest` service, and PyPI's `make` and `layer` taking it from
the host.
