---
"@packall/core": patch
---

`bundle`, `bundleLocked` and `bundleResolved` reject unsafe paths and conflicting destinations
before writing any output. Each staged payload must be a regular file inside the staging directory
with the measured byte count. Custom filesystems need `realPath` and `stat`. Without `lstat`,
they must also list dangling links in `readDirectory` so preflight can distinguish them from missing files.
