---
"@packall/npm": minor
---

A backend built with `make` or `layer` no longer sends packall's `user-agent`. Pass your own in
`headers`; without one, a request carries whatever the `HttpClient` adds. `npmb` and `packall` still
name packall.
