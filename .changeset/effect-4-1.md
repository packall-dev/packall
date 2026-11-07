---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
"@packall/registry-npm": minor
---

**Breaking for library consumers: packall runs on Effect 4.1.** `@packall/core`,
`@packall/cli-core`, `@packall/npm` and `@packall/registry-npm` peer-depend on `effect@~4.1.2`,
where they asked for `~4.0.0`, and `@packall/cli` depends on `effect@4.1.2`. Install a 4.1 release
of `effect` from 4.1.2 alongside them, with `@effect/platform-node` and
`@effect/platform-node-shared`, where a program uses them, at the same version.

A command `makeBundleCommand` builds, such as `bundleCommand` and `npmbCommand`, requires Effect's
`Digest` service where it required `Crypto`. `main` from `@packall/cli-core/node` provides it. A
host that runs the command itself provides `NodeCrypto.layerDigest` from `@effect/platform-node`,
which `NodeServices.layer` no longer includes. A host that supplies its own layers changes with
Effect too: a `FileSystem` sets `File.Info.dev` as a `bigint`, and `Terminal.make` takes a `size`.

The `packall` and `npmb` commands take the same flags and print the same output.
