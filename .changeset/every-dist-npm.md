---
"@packall/npm": minor
---

The backend returns exactly one dist per version, under npm's own file name whatever its tarball
URL, so an npm bundle, its manifest and its `--json` output are unchanged. `tarballUrl` takes the
dist as its second argument.
