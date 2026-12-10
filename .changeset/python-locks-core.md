---
"@packall/core": minor
---

`LockedTree.refresh` says how to bring a lockfile up to date, as the sentence a
`LockfileIncompleteError` prints. Without it, the error still says to run `<format> install`. Its
message says "the manifest declares" where it said "the package.json declares".

`LockedTree.unbundled` holds the projects a lockfile's roots reach that the registry does not
serve, each an `UnbundledPin`: the edge to it, and the package it leaves. A manifest that declares
one the run reaches has not drifted from the lockfile.

The drift check reads what the run reaches: the roots the ecosystem follows, and what they reach
through the edges it follows. A declared dependency the lockfile pins only where the run does not
reach fails, where before any package the file pinned passed.

`LockedResolveOptions.resolvesFresh`, when false, keeps a `LockfileIncompleteError` and a
`LockfileOutOfDateError` from suggesting `--lockfile off`, for an input with no version ranges to
resolve instead.
