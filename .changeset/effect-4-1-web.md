---
"@packall/web": patch
---

The API reference shows `digestOf`, `hexDigestOf`, `verifyIntegrity`, `bundle`, `bundleLocked`,
`bundleResolved` and the commands requiring Effect's `Digest` service, and PyPI's `make`, `layer`
and `pypiPlugin` taking it from the host. Its examples provide `NodeCrypto.layerDigest`, which
`NodeServices.layer` no longer includes.
