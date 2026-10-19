---
"@packall/core": minor
---

**Breaking: the default ecosystem reads an input file.**

- An `Ecosystem` implements `readInputFile(filePath, content, options)`, which parses the
  supplied content and returns a `Result`, and `lockfiles`, which lists the lockfile names the ecosystem
  reads, each with the `--lockfile` value that asks for it, as a `LockfileName`.
- `readInputFile` takes the ecosystem router as its second argument and requires its options,
  `readInputFile(filePath, ecosystems, options)`, and hands the content to `ecosystems.default`.
  It tries no other ecosystem.
- `LockedTree.format` is a `string`: the name its ecosystem gives the tool that wrote the file.
- `lockedKey` is exported. It builds a key of `LockedTree.packages`.
