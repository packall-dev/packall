---
"@packall/web": minor
---

The runner's form has a `--spec-file` row. It attaches any number of files, and a command with only
a spec file can run. A shared link carries each path as its own `?spec-file=`, without the files,
and the row says so. The flag reference and the form print a word alias with two dashes:
`--spec-file, --specs-file`.

"Bundle from a file" and the landing page use `--spec-file` for a list of specs, and `--file` for a
`package.json` or a lockfile. The API reference documents `readSpecFile`, `parseSpecFile` and
`UnrecognizedInputFileError`.
