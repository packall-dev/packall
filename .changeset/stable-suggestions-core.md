---
"@packall/core": minor
---

`VersionNotFoundError` and `NoMatchingVersionsError` accept the stable versions of a package as a
last argument and expose them as `stable`. When a package also has prereleases, the
message lists the latest stable ones as "Most recent stable versions". `available` still holds
every published version.
