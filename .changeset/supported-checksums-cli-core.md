---
"@packall/cli-core": patch
---

`toText` now reports how many packages had at least one file without a supported checksum.
`toJson` includes files with only unsupported checksums in the `unverified` count.
