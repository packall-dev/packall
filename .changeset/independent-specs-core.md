---
"@packall/core": minor
---

`LockedResolveOptions` gains `specs`. `resolveLocked`, `planLocked` and `bundleLocked` resolve them
beside the lockfile's graph and merge the two by package key.
