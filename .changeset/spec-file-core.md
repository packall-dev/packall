---
"@packall/core": minor
---

**Breaking: `readInputFile` no longer reads a list of specs.** `readSpecFile` and `parseSpecFile`
read one, and both take the ecosystem router. `InputFileKind.List` is gone. Content the default
ecosystem does not recognise fails with the new `UnrecognizedInputFileError`.
