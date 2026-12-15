---
"@packall/core": minor
---

`planWithLocks` resolves a lockfile per ecosystem and additional fresh specs in one
plan. The platform size limit applies to the combined result. URLs keep their scheme even
when it matches an ecosystem ID. `FilesMissingError` identifies the ecosystem whose
file selection left an environment uncovered.
