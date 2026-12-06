---
"@packall/core": minor
---

`LockedTree.refresh` says how to bring a lockfile up to date, as the sentence a
`LockfileIncompleteError` prints. Without it, the error still says to run `<format> install`. Its message says "the manifest declares" where it said "the package.json declares".
