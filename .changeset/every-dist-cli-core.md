---
"@packall/cli-core": minor
---

For a package with several files, `toJson` lists the package once, with `integrity` and `tarball`
both `null`, and its `unverified` entry gives how many of its files had no checksum:
`demo@1.0.0 (1/3)`. A package with one file prints as it did.
