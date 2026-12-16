---
"@packall/cli": patch
"@packall/pypi": patch
---

PEP 658 `.metadata` sidecar requests now append `.metadata` to the file URL's pathname before
any query string instead of appending it to the end of the query string.
