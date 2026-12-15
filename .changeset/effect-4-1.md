---
"@packall/cli": minor
---

**Breaking for library consumers.** `@packall/cli` depends on `effect@4.1.2`.
Programs running `bundleCommand` directly must provide Effect's `Digest` service in place of
`Crypto`. On Node, use `NodeCrypto.layerDigest` from `@effect/platform-node`.
The `packall` executable supplies this service.
