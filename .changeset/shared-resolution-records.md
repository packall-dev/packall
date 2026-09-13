---
"@packall/core": patch
---

Resolve from a registry and resolve from a lockfile now record packages through the same code:
adding a package, merging each further reason it was pulled in for, and ordering the result by
name and then version. Resolutions are unchanged.
