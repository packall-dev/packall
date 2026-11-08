---
"@packall/cli": patch
"@packall/npm": patch
---

Archives are written by Effect's `Tar.encode`, the same tar writer on Node and in the browser
runner. An archive holds the same entries, names and contents as before, and `--gzip-level` still
sets the gzip level. Its tar headers change on Node: every entry's mtime is the epoch, where a file
carried its time on disk, every file has mode 0644 and every directory 0755, and the entries inside
each directory are sorted. The same tree now packs to the same bytes whenever and wherever it is
packed.
