---
"@packall/web": patch
---

The API reference lists `streamTar`, `Archiver` says the tar is shared and only compression is the
host's, and Node's `layerArchiver` says it gzips `streamTar` with zlib. The runner packs archives
with `streamTar`, and its `tar` command reads and writes with Effect's `Tar`.
