---
"@packall/cli": patch
"@packall/npm": patch
---

Permanent HTTP 200 npm registry responses that are not valid JSON or not a valid packument now
fail immediately without backoff retries, while midstream response-body read errors continue to
retry.
