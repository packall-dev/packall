---
"@packall/web": patch
---

The API reference lists `streamTar`, and `Archiver` says the tar is shared and only compression is
the host's. The runner packs archives with `streamTar`, and its `tar` command reads and writes with
Effect's `Tar`.
