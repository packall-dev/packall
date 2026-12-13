---
"@packall/cli": minor
---

**Breaking for library consumers: the library half of `@packall/cli` is a new package,
`@packall/cli-core`.** It holds what every command shares: the command factory, the flag
descriptors, input, prompts, the progress renderer and the summary. `@packall/cli` keeps
`packall`'s own values: `bundleCommand`, `descriptors`, `flagDescriptors` and `cli`.

Import every other export of `@packall/cli` from `@packall/cli-core`, under the same name: `Config`,
`collectInput`, `ProgressRenderer`, `toText`, `toJson`, `VERSION` and the rest. These are
exceptions:

- `Transport` is in `@packall/plugin`, and `Tty` and `announcePlatform` are in `@packall/host/cli`.

- `Npmrc`, the service npm's command asks the host for, is in `@packall/npm/command`.
- `LoadedNpmrc`, the type it returns, is in `@packall/npm/node`, which already exported it.
- `sharedFlagsFor` replaces `flags`, and `specsArgumentFor` replaces `specsArgument`.
- `specsWithLockfileError` is gone.

`@packall/cli/node` is gone. Import `layerTty` from `@packall/host/node`, and `layerNodeTransport`,
which replaces `layerTransport`, from the same entry point. Import `layerNpmrc` from
`@packall/npm/node`.
