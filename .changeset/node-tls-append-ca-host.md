---
"@packall/host": patch
---

`layerTransport` from `@packall/host/node` trusts the certificates in `tls.ca` alongside the
roots returned by `tls.getCACertificates("default")`. A custom list cannot restrict trust
to those issuers alone.
