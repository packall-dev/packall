---
"@packall/npm": minor
---

The backend returns exactly one dist per version, under npm's own file name whatever its tarball
URL, so each npm package still has one file in a bundle. `tarballUrl` takes the
dist as its second argument.
