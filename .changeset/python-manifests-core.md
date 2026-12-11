---
"@packall/core": minor
---

`InputFileKind.PackageJson` is now `InputFileKind.Manifest`, whose value is `"manifest"`, since
every ecosystem's manifest reads as one.

An input file can include others. `Ecosystem.includedFiles` names the files one includes, none by
default, and `readInputFile` reads them, and the ones they include, before the ecosystem reads the
file, which finds them through `InputFileOptions.included` as `IncludedFile`s. `readInputFile`
fails naming an included file that is missing, and now requires `Path`.

`InputFileResult.lockable` says whether a lockfile can pin a manifest, and
`InputFileResult.settings` carries what the file says that only its ecosystem reads.

`Ecosystem.filesRefused` says why a version `bundledFiles` kept no file of must not fall back to
every file, as when none installs where the run targets or none that does matches a pinned hash.
The run then fails with the new `FilesRefusedError` instead of bundling every file.
