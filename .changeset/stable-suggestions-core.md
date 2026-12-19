---
"@packall/core": minor
---

`VersionNotFoundError` and `NoMatchingVersionsError` accept the stable versions of a package as a
last argument and expose them as `stable`. When some are given, the message lists the latest of
them as "Most recent stable versions". `available` still holds every published version.
