---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
---

The command a run prints to reproduce itself now carries `--npmrc` and `--rewrite-tarball-host`
when they were given, with the `.npmrc` path written relative to the working directory. Without
them, the printed command could reach other registries than the run did.

In `@packall/core`, new exports: the `TlsSettings` type, `strictTls`, `TransportFailureVisibility`,
`connectTimeoutFor` and `DEFAULT_PREFLIGHT_TIMEOUT`. They were defined in `@packall/npm`, which
re-exports all five, so a backend for another ecosystem can use them without depending on npm's.
In `@packall/cli-core`, `Transport.Options.tls` and `Transport.Service.failureVisibility` are
typed from `@packall/core`.
