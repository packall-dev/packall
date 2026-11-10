---
"@packall/core": minor
---

`streamTar` returns the uncompressed tar of an archive's entries, read through the injected
`FileSystem` and encoded with Effect's `Tar.encode`, for an `Archiver` to compress and write.
`layerArchiver` from `@packall/core/node` is built on it and gzips with zlib. It now reads the
staging tree and writes the archive through the `FileSystem` it is given, using `stat`,
`readDirectory`, `readFile`, `stream` and `sink`, where it read and wrote the disk directly; a
`FileSystem` built with `FileSystem.make` provides `stream` and `sink` from `open`. Its archives
change too: every entry's mtime is the epoch, every file has mode 0644 and every directory 0755,
the entries inside each directory are sorted, and the gzip header names no operating system, so
the same tree gives the same bytes on any system. An out-of-range `gzipLevel` fails with an
`ArchiveError`. Entry paths are separated by `/` on every platform. `@packall/core` no longer
depends on `tar`.
