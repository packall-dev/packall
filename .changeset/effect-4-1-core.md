---
"@packall/core": minor
---

**Breaking: install `effect@~4.1.2` alongside `@packall/core`.** Hashing and bundling require Effect's
`Digest` service in place of `Crypto`. On Node, provide `NodeCrypto.layerDigest` from
`@effect/platform-node`. In a browser, provide `Digest.layerWebCrypto` from `effect/crypto/Digest`.

`digestOf`, `hexDigestOf` and `verifyIntegrity` no longer fail with `PlatformError`, so remove any handler
for it.
