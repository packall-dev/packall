---
"@packall/core": minor
"@packall/npm": minor
---

`@packall/core` exports the `TlsSettings` type, `strictTls`, `TransportFailureVisibility`,
`connectTimeoutFor` and `DEFAULT_PREFLIGHT_TIMEOUT`, so a backend for another ecosystem can use
them without depending on npm's. They were exports of `@packall/registry-npm`, and `@packall/npm`
re-exports all five.
