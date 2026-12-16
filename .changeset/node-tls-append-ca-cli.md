---
"@packall/cli": patch
"@packall/npm": patch
---

Configuring `.npmrc` `ca` or `cafile` now appends those certificates to Node's default CA store
instead of replacing it, so mixed setups with a private scoped registry and a public registry
keep verifying certificates for both.
