---
"@packall/cli": minor
"@packall/cli-core": minor
---

**Breaking for library consumers: the library half of `@packall/cli` is a new package,
`@packall/cli-core`.** It holds what every command shares: the command factory, the flag
descriptors, input, prompts, the progress renderer and the summary. `@packall/cli` keeps
`packall`'s own values: `bundleCommand`, `descriptors`, `flagDescriptors` and `cli`. It depends on
`@packall/cli-core` and `@packall/npm`, in place of `@packall/core`, `@packall/registry-npm` and
the `@effect/platform-node` packages.

Import every other export of `@packall/cli` from `@packall/cli-core`, under the same name: `Config`,
`Tty`, `Transport`, `collectInput`, `ProgressRenderer`, `toText`, `toJson`, `VERSION` and the rest.
`@packall/cli-core`'s changelog lists how they changed since 0.5.6. Five are exceptions:

- `Npmrc`, the service npm's command asks the host for, is in `@packall/npm/command`.
- `LoadedNpmrc`, the type it returns, is in `@packall/npm/node`, which already exported it.
- `sharedFlagsFor` replaces `flags`, and `specsArgumentFor` replaces `specsArgument`.
- `specsWithLockfileError` is gone.

`@packall/cli/node` is gone. Import `layerTransport` and `layerTty` from `@packall/cli-core/node`,
and `layerNpmrc` from `@packall/npm/node`.
