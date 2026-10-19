---
"@packall/cli": minor
"@packall/npm": minor
---

The command a run prints to reproduce itself now carries `--npmrc` and `--rewrite-tarball-host`
when they were given, with the `.npmrc` path written relative to the working directory. Without
them, the printed command could reach other registries than the run did.
