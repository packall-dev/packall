---
"@packall/npm": minor
---

`@packall/npm/command` exports `npmPlugin`, npm's plugin for `@packall/cli-core`'s
`makeBundleCommand`. It owns `--optional`, `--peer`, `--npmrc` and `--rewrite-tarball-host`, which
`npmDescriptors` holds, reads `--prod` as "skip `devDependencies`", and asks the host for `Npmrc`
and `Transport`. `NpmEcosystem.id` is also a static member, so code can name npm without building
an ecosystem.
