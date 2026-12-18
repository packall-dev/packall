---
"@packall/web": patch
---

"Bundle from a file" covers a `pyproject.toml` that resolves its own ranges, a requirements file
with `-r`, `-c` and hash pins, `requires-python`, and the Python files packall names and does not
read. The API reference documents `InputFileKind.Manifest`, `Ecosystem.includedFiles`,
`IncludedFile`, `Ecosystem.filesRefused`, `FilesRefusedError`, `InputFileOptions.included`, `InputFileResult.lockable` and `settings`,
the file settings `definePlugin`'s `describe` receives, `ResolvedInput.fileSettings` and `fromFile`, `PinnedLockfile.settings`,
`EcosystemHelp.command` and `textFormat`, and `PypiEcosystemOptions`'
new options. The PyPI overview says what `--file` reads. The browser runner reports a
`FilesRefusedError` as an integrity failure.
