---
"@packall/core": minor
---

Install `effect@~4.1.2` alongside `@packall/core`. Hashing uses Effect's `Digest` service,
which replaces `effect/Crypto` in Effect 4.1. `digestOf`,
`hexDigestOf` and `verifyIntegrity` require `Digest` where they required `Crypto`, and have no error
channel, so their error type is `never` rather than `PlatformError`. `bundle`, `bundleLocked` and
`bundleResolved` require `Digest` in place of `Crypto` too. On Node, provide
`NodeCrypto.layerDigest` from `@effect/platform-node`. In a browser, `Digest.layerWebCrypto` from
`effect/crypto/Digest` hashes with WebCrypto.
