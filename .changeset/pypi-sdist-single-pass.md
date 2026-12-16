---
"@packall/pypi": patch
---

Reading dependency metadata and build requirements from a `.tar.gz` source distribution now
decompresses the archive in a single pass instead of twice.
