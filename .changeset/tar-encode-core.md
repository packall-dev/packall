---
"@packall/core": minor
---

**Breaking for custom filesystems: `layerArchiver` from `@packall/core/node` works through the
`FileSystem` it is given.** That service must provide `stat`, `readDirectory`, `readFile`, `stream` and
`sink`. The same tree now gives the same archive bytes on any system.

`streamTar` encodes a tree for an `Archiver` of your own to compress and write.
