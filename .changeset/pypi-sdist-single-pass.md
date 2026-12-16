---
"@packall/pypi": patch
---

When PyPI needs both dependency metadata and build requirements from a `.tar.gz` source
distribution, it reads them in one pass through the compressed archive.
