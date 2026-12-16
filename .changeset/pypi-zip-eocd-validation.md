---
"@packall/cli": patch
"@packall/pypi": patch
---

When reading wheel metadata, Packall skips ZIP end records whose comment length does not match
the remaining bytes. It also skips empty byte ranges instead of requesting them from the index.
