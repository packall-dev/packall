---
"@packall/core": patch
---

`per-spec` and `single` archives no longer write any entry as a hard link to another. The
staging tree is built with hard links, and node-tar takes `dev:ino` as a file's identity, so on
a platform where those numbers are not unique — Windows reports the same `ino` for different
files — one package's path could be written as a link to a different package's file. Extracted,
that package's tarball held the other one's bytes, in a bundle that reported success and listed
the correct integrity for both.
