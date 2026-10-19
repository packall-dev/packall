---
"@packall/npm": minor
---

`parseInputFile` reads a `package.json` or a lockfile, and no longer a list of specs. A spec list,
or any other non-empty text that does not start with `{` and is not a lockfile npm recognises,
fails with `UnrecognizedInputFileError` from `@packall/core`. An empty file fails with
`InvalidInputFileError`, as before.
