---
"@packall/core": patch
"@packall/cli": patch
"@packall/web": patch
---

`--layout flat` reports one artifact per file rather than one for the output directory.

`dir` reports its tree as a single artifact because the paths are what make it importable,
so the tree is the unit. Flat has no paths to preserve and every file publishes on its own,
so a run over 56 packages said "1 artifact" while writing 58 files. It now counts each
tarball, plus `bundle-manifest.json` and `IMPORT.md` — every loose file the run produced,
so the total matches what `ls` shows.

Artifacts carry a new `file` kind for those two, and the summary no longer prints a package
count for an artifact that holds none: `bundle-manifest.json  1.6 KB  (0 packages)` read as
a fault rather than a fact.

The browser's artifact panel leaves the two summary files out. It answers "what did that
command make" for the purpose of downloading one, and nobody downloads a bundle to get its
README.
