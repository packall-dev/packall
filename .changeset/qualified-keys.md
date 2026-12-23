---
"@packall/core": minor
---

**Breaking: a package's key names its ecosystem,** as in `npm:react@18.2.0`. `packageKey` takes the
ecosystem's id first. Look a key up with `indexPackages` rather than parsing it, and read `ecosystem`,
`name` and `version` from the package.
