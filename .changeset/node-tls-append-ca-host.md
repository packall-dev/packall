---
"@packall/host": patch
---

`layerTransport` from `@packall/host/node` now appends configured `tls.ca` certificates to Node's
default CA store (`tls.getCACertificates("default")`) instead of replacing it, so requests to
public hosts keep verifying alongside private registries signed by a custom CA.
