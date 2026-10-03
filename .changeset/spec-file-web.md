---
"@packall/web": minor
---

The runner's form has a `--spec-file` row that attaches any number of files, and a command with
only a spec file can run. A shared link carries each path as its own `?spec-file=`, and the row
says that the files themselves do not travel. The flag reference and the form print a word alias
with two dashes, as in `--spec-file, --specs-file`.

"Bundle from a file", the landing page and the README examples read a list of specs with
`--spec-file`, and say that `--file` takes a `package.json` or a lockfile. The API reference
documents `readSpecFile`, `parseSpecFile` and `UnrecognizedInputFileError`.
