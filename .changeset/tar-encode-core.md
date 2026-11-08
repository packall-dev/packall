---
"@packall/core": minor
---

`streamTar` returns the uncompressed tar of an archive's entries, read through the injected
`FileSystem` and encoded with Effect's `Tar.encode`, for an `Archiver` to compress and write.
`layerArchiver` from `@packall/core/node` is built on it and gzips with zlib, so it now reads the
staging tree through the `FileSystem` it is given, using `stat`, `readDirectory` and `stream`, where
it read the disk directly. `@packall/core` no longer depends on `tar`.
