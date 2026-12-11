---
"@packall/npm": patch
---

`NpmEcosystem.importGuide` writes its commands against the directory a bundle keeps npm's
tarballs in, when that is not the bundle's root.
