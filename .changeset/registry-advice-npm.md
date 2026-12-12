---
"@packall/npm": patch
"@packall/cli": patch
---

When an npm registry is unreachable, the error now suggests checking whether access requires
a proxy. The command ignores the `proxy` and `https-proxy` settings in `.npmrc`.
