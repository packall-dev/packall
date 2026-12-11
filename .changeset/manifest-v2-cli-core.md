---
"@packall/cli-core": minor
---

`toJson` writes each root's and package's `ecosystem`, and each package's `files`, as the bundle's
manifest records them. A dry run leaves out their `bytes`. `tarball` and `integrity` are
unchanged, and still `null` for a package with more than one file.
