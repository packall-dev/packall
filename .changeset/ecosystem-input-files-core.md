---
"@packall/core": minor
---

**Breaking: `readInputFile(filePath, ecosystems, options)` reads files of the default ecosystem,** and
requires `Path`. It no longer reads a list of specs. Use `readSpecFile` or `parseSpecFile` for one.

`InputFileKind.PackageJson` is now `InputFileKind.Manifest`, `InputFileKind.List` is gone, and
`LockedTree.format` is a string. A file no reader recognises fails with `UnrecognizedInputFileError`.
