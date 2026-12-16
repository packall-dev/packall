---
"@packall/cli": patch
"@packall/npm": patch
---

With `.npmrc` `ca` or `cafile`, the Node commands now trust both the configured certificates
and the default roots Node exposes. This broadens trust for existing configurations.
If your policy requires only the listed issuers, review it before upgrading.
