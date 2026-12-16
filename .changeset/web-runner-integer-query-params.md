---
"@packall/web": patch
---

Shared runner links use the CLI integer parser. Empty and invalid values are ignored.
Explicit zero and whole values written as `1e3` or `1.0` survive a round trip.
