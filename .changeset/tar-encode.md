---
"@packall/cli": patch
"@packall/npm": patch
---

Archives are written by Effect's `Tar.encode`, the same tar writer on Node and in the browser
runner. An archive holds the same files with the same contents, and extracts to the same tree. Its
tar headers change on Node: every entry's mtime is the epoch, where a file carried its time on
disk; every file has mode 0644 and every directory 0755, where each kept its mode from disk; and
the entries inside each directory are sorted, and written depth first. The same tree now packs to
the same bytes whenever and wherever it is packed.
