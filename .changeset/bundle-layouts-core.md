---
"@packall/core": minor
---

A bundle that holds packages from more than one ecosystem keeps each ecosystem's files in a
directory named for its id under `dir`, `single` and `flat`, the default's included, and its
manifest records the nested paths. `nestsByEcosystem` says whether a set of packages nests, and
`outputEntries` lists what a run writes at the top of `outDir`, before anything is downloaded.
A run with one ecosystem writes what it did.

`perSpecArchiveName` names the archive of a root whose ecosystem is not the run's default with
that ecosystem's id, joined with `+`: `pypi+requests==2.32.3.tgz`.

`Ecosystem.indexFiles` returns the `IndexFile`s a tree of an ecosystem's packages holds beside
them, such as an index an installer reads, none by default. Every layout but `flat` writes them,
under the ecosystem's directory when the bundle nests.

`Ecosystem.importGuide` takes the directory a bundle keeps the ecosystem's files in, when that is
not the bundle's root. `importGuide` takes `PlacedGuideSection`s, and in one with a `directory` it
names the directory and puts the instructions beneath a heading of their own.
