---
"@packall/cli": minor
---

The `descriptors` export includes `config`, `noConfig`, `printConfig`, `saveConfig` and
`experimentalPolicy` for `packall`.

`descriptors.prod` and the `prod` entry in `flagDescriptors` are in the `Selection` group rather
than `Input`, so code that groups flags by `group` lists `--prod` with the other selection flags.
