---
"@packall/core": minor
---

`LockedTree.refresh` says how to bring a lockfile up to date, as the sentence a
`LockfileIncompleteError` prints. Without it, the error still says to run `<format> install`. Its message says "the manifest declares" where it said "the package.json declares".

`LockedTree.unbundled` names the projects a lockfile's roots reach that the registry does not
serve. A manifest that declares one of them has not drifted from the lockfile.

`LockedResolveOptions.resolvesFresh`, when false, keeps a `LockfileIncompleteError` from suggesting
`--lockfile off`, for a manifest whose ranges cannot be resolved instead.
