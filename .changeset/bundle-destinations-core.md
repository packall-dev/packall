---
"@packall/core": patch
---

`bundle`, `bundleLocked` and `bundleResolved` reject unsafe paths and conflicting destinations before
they write any output. A custom filesystem needs `realPath` and `stat`. Without `lstat`, it must also
list dangling links in `readDirectory`.
