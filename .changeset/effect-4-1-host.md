---
"@packall/host": minor
---

`@packall/host` requires `effect@~4.1.2` as a peer. Keep `@effect/platform-node` and
`@effect/platform-node-shared` at the same version as Effect when using them.

Commands built by `makeBundleCommand` require Effect's `Digest` service. `main` from
`@packall/host/node` provides it. Custom Node hosts should add `NodeCrypto.layerDigest`
from `@effect/platform-node` alongside `NodeServices.layer`. When supplying your own layers,
set `File.Info.dev` to a `bigint` and pass a `size` to `Terminal.make`.
