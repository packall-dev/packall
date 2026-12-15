---
"@packall/cli": minor
---

**Breaking for library consumers.** Import the shared command factory, flag descriptors,
`Config`, `collectInput`, `ProgressRenderer`, `toText` and `toJson` from `@packall/host/cli`.
`@packall/cli` exports `bundleCommandInput`, `bundleCommand`, `descriptors`, `flagDescriptors`
and `cli`. Use `bundleCommandInput.toolVersion` for the version of `packall`.

- `Transport` is in `@packall/plugin`, and `Tty` and `announcePlatform` are in `@packall/host/cli`.
- `Npmrc`, the service npm's command asks the host for, is in `@packall/npm/command`.
- `LoadedNpmrc`, the type it returns, is in `@packall/npm/node`, which already exported it.
- `sharedFlagsFor` replaces `flags`, and `specsArgumentFor` replaces `specsArgument`.
- `specsWithLockfileError` is gone.

`@packall/cli/node` is gone. Import `layerTransport` and `layerTty` from `@packall/host/node`, and
`layerNpmrc` from `@packall/npm/node`.

The service keys follow the packages: `@packall/cli/Tty` is `@packall/host/Tty`, and
`@packall/cli/Transport` is `@packall/plugin/Transport`. A layer built for the old key satisfies
neither service.
