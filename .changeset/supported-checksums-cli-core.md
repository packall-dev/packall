---
"@packall/host": patch
---

`toText` reports how many packages had at least one file without a supported checksum. `toJson`
lists such a package once in `unverified`, and for a package with several files gives how many
of them have none: `demo@1.0.0 (1/3)`.
