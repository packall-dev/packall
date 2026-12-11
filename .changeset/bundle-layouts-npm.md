---
"@packall/npm": patch
---

`NpmEcosystem.importGuide` writes its commands against the directory a bundle keeps npm's
tarballs in, when that is not the bundle's root. Such a bundle in an archive is unpacked into a
`./bundle` the guide makes first, and one in a directory uploads as it stands.
