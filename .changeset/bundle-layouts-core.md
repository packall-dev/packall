---
"@packall/core": minor
---

**Breaking: layout helpers take the run's ecosystems.** `perSpecArchiveName` takes a root and the
router, and `importGuide` takes a `sections` list in place of `packageCount` and `layout`.

`outputEntries` lists what a run would write before it downloads anything. A bundle with packages
from more than one ecosystem keeps each one's files in a directory of its own under `dir`, `single`
and `flat`. An `OutputError` says why it stopped the run in `problem` and lists the files already
there in `existing`.
