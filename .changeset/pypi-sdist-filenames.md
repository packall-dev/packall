---
"@packall/pypi": patch
---

Reading a source distribution filename from a PyPI index now takes linear time even
when the filename contains thousands of dashes.
