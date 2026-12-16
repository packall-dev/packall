---
"@packall/cli": patch
"@packall/npm": patch
---

When an npm registry returns a complete HTTP 200 response with invalid package metadata,
the request now fails on the first attempt. Interrupted metadata downloads still retry.
