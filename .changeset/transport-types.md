---
"@packall/core": minor
"@packall/npm": minor
---

`@packall/core` exports the `TlsSettings` type, `strictTls`, `TransportFailureVisibility`,
`connectTimeoutFor` and `DEFAULT_PREFLIGHT_TIMEOUT`. They were defined in `@packall/npm`, which
re-exports all five, so a backend for another ecosystem can use them without depending on npm's.
