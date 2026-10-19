---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
"@packall/registry-npm": minor
---

**Breaking for library consumers: packall is built on Effect 4.0.0.** `@packall/core`,
`@packall/cli-core`, `@packall/npm` and `@packall/registry-npm` peer-depend on `effect@~4.0.0`,
where `@packall/core` and `@packall/registry-npm` asked for exactly `4.0.0-beta.103`.
`@packall/cli` depends on `effect@4.0.0` itself. Install `effect@4.0.0` or a later 4.0 patch
alongside the others, and move
`@effect/platform-node` and any other `@effect/*` package to the same version. Effect releases
every package under one version number.

Effect 4.0.0 renames what the beta exported, so code that builds on packall's layers changes with
it:

- `effect/unstable/cli`, `effect/unstable/http` and `effect/unstable/process` are `effect/cli`,
  `effect/http` and `effect/process`. Effect still tags all three `@stability unstable`, which
  means they may break in a minor release. For that reason the peer range takes patch releases
  and stops short of 4.1.
- The CLI constructors are capitalised: `Flag.Boolean`, `Flag.Int`, `Flag.String`, `Flag.Literals`,
  `Flag.File`, `Flag.Directory`, `Argument.String`, `Prompt.Select` and `Prompt.MultiSelect`.
- `effect/Encoding` is split into `effect/encoding/Base64` and `effect/encoding/Hex`.
- `FileSystem.File.Info.size` is a `ByteSize`. A `FileSystem` layer of your own builds it with
  `ByteSize.bytes`, where it called `FileSystem.Size`.

The `packall` and `npmb` commands take the same flags and print the same output.
