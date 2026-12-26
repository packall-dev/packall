---
"@packall/npm": patch
"@packall/cli": patch
---

A `pnpm-lock.yaml` that also pins pnpm itself or `configDependencies`, as pnpm 12 writes it, now pins
the project's dependencies and leaves pnpm's own out. Reading the file used to fail, and bundling a
workspace member resolved its version ranges fresh instead.
