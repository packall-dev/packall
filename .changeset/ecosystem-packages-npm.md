---
"@packall/npm": minor
---

`@packall/npm` succeeds `@packall/registry-npm`. Replace the name in imports and in
`package.json`. The main entry and `/node` retain their export names.

`npm install -g @packall/npm` installs `npmb`. Scripts that run its entry point directly
can use `@packall/npm/bin/npmb`.

`@packall/npm/command` exports `npmbCommand`, the `npmb` command, for a runner that registers it,
and `Npmrc`, the service it asks the host for, keyed `@packall/npm/Npmrc`. `@packall/npm/node`
exports `layerNpmrc`, which supplies `Npmrc` on Node.

`@packall/npm` depends on `@packall/cli-core` for `npmb`, so installing it installs
`@packall/cli-core` too. Its main entry and `/node` load nothing from `@packall/cli-core`, so a
program that only fetches from a registry does not load the CLI.
