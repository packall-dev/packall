---
"@packall/cli-core": minor
---

**Breaking: under a lockfile, `ResolvedInput.specs` now holds the specs to resolve beside it.** It
held the lockfile's roots. `PinnedBy` gains `unpinnedSpecs`, the count the summary prints.
