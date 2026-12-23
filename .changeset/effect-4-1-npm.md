---
"@packall/npm": minor
---

**Breaking: install `effect@~4.1.2` alongside `@packall/npm`.** If you run `npmbCommand` directly on
Node, provide Effect's `Digest` service with `NodeCrypto.layerDigest` from `@effect/platform-node`.
