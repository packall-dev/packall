---
"@packall/core": patch
---

Checksum errors and warnings replace control characters in registry hash names
and digests with the Unicode replacement character. Verification still uses the original values.
